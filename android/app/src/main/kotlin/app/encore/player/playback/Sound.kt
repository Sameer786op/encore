package app.encore.player.playback

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import androidx.core.content.edit
import androidx.media3.common.C
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Timeline
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.AudioProcessorChain
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.audio.SonicAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.audio.AudioRendererEventListener
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import app.encore.player.core.ChainParameters
import app.encore.player.core.KaraokeVoice
import app.encore.player.core.LIKELY_DB
import app.encore.player.core.LoudnessListener
import app.encore.player.core.RecordSpeed
import app.encore.player.core.SoundChain
import app.encore.player.core.SoundControls
import app.encore.player.core.SoundMeter
import app.encore.player.core.SoundSettings
import app.encore.player.core.SpaceMode
import app.encore.player.core.StreamQuality
import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.levellingDb
import app.encore.player.core.warmRooms
import app.encore.player.data.LocalFiles
import app.encore.player.sources.Audius
import app.encore.player.sources.Stations
import app.encore.player.youtube.AudioStream
import app.encore.player.youtube.Streams
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The sound settings, and the way from them to the music: what the screens change here reaches the
 * audio thread through [controls], and what the music does comes back through the meter.
 */
@UnstableApi
class Sound(context: Context, private val streams: Streams, private val audius: Audius, private val stations: Stations, private val files: LocalFiles) {
    private val scope = MainScope()
    private val prefs = context.getSharedPreferences("sound", Context.MODE_PRIVATE)
    private val loudness = context.getSharedPreferences("loudness", Context.MODE_PRIVATE)
    private val audio = context.getSystemService(AudioManager::class.java)

    private val _settings = MutableStateFlow(SoundSettings.fromJson(prefs.getString(SETTINGS, null)))
    val settings: StateFlow<SoundSettings> = _settings.asStateFlow()

    /** how much of the voice is left in; Full is karaoke off. Not saved, as on the desktop */
    private val _karaoke = MutableStateFlow(KaraokeVoice.Full)
    val karaoke: StateFlow<KaraokeVoice> = _karaoke.asStateFlow()

    private val _headphones = MutableStateFlow(false)
    /** something for the ears is connected, wired or not */
    val headphones: StateFlow<Boolean> = _headphones.asStateFlow()

    internal val controls = SoundControls()
    internal val meter = SoundMeter()
    private var saving: Job? = null
    /** the sample rate songs come at: the rooms are made for it */
    @Volatile private var sampleRate = 48_000

    /** how fast songs play, and whether their key goes along */
    val speed: Flow<PlaybackParameters> = _settings.map {
        val speed = it.playbackSpeed.toFloat()
        PlaybackParameters(speed, if (it.keepPitch) 1f else speed)
    }.distinctUntilChanged()

    init {
        apply()
        val devices = object : AudioDeviceCallback() {
            override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = look()
            override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) = look()
            private fun look() {
                _headphones.value = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type in FOR_EARS }
            }
        }
        audio.registerAudioDeviceCallback(devices, Handler(Looper.getMainLooper()))
    }

    fun change(edit: (SoundSettings) -> SoundSettings) {
        val next = edit(_settings.value)
        if (next == _settings.value) return
        _settings.value = next
        apply()
        // a slider on the move changes them many times a second
        saving?.cancel()
        saving = scope.launch {
            delay(300)
            prefs.edit { putString(SETTINGS, next.toJson()) }
        }
    }

    fun setKaraoke(voice: KaraokeVoice) {
        _karaoke.value = voice
        apply()
    }

    private fun apply() {
        controls.parameters = ChainParameters(_settings.value, _karaoke.value)
        prepareRooms()
    }

    /** Spatial Audio's and 8D's rooms are made away from the music, which goes on plain until they're there */
    private fun prepareRooms() {
        if (_settings.value.space.mode == SpaceMode.Off) return
        val rate = sampleRate.toDouble()
        scope.launch(Dispatchers.Default) { warmRooms(rate) }
    }

    internal fun playsAt(rate: Int) {
        if (rate == sampleRate) return
        sampleRate = rate
        prepareRooms()
    }

    /** the bass of what's being heard, 0 to 1: about -50 dB to -10 dB below 150 Hz */
    fun bass(track: Track, positionMs: Long): Double {
        val level = meter.read(track.sourceId.hashCode(), positionMs * 1000) ?: return 0.0
        return ((20 * log10(max(level.bass, 1e-6)) + 50) / 40).coerceIn(0.0, 1.0)
    }

    /** what's known about a song's stream, once it has been looked up */
    fun streamOf(track: Track): AudioStream? = if (track.source == TrackSource.YouTube) streams.cached(track.sourceId) else null

    /** what a song or a station really plays at, once it has been looked up */
    fun qualityOf(track: Track): StreamQuality? = when (track.source) {
        TrackSource.Audius -> audius.quality(track.sourceId)
        TrackSource.Station -> stations.quality(track.sourceId)
        TrackSource.Local -> files.quality(track.sourceId)
        TrackSource.YouTube -> streamOf(track)?.let { StreamQuality(it.codec, (it.bitrate / 1000.0).roundToInt(), it.sampleRate, premium = it.premium) }
    }

    /** how many samples a second the phone sends to what's being listened on; it brings finer sound down to that */
    val outputRate: Int get() = audio.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)?.toIntOrNull() ?: 48_000

    /** how loud songs and stations were found to be by listening to them, by their ids, in dB against YouTube's level */
    private val found = ConcurrentHashMap<String, Float>().apply {
        for ((id, db) in loudness.all) if (db is Float) put(id, db)
    }

    /** how loud it was mastered, in dB against the level songs are brought to */
    fun loudnessOf(track: Track): Double? = loudnessOf(track.source, track.sourceId)

    private fun loudnessOf(source: TrackSource, sourceId: String): Double? =
        if (source.isHeard) found[sourceId]?.toDouble() else streams.cached(sourceId)?.loudnessDb

    /** how far levelling moves a song */
    internal fun levelDb(source: TrackSource, sourceId: String): Double = levellingDb(loudnessOf(source, sourceId) ?: if (source.isHeard) LIKELY_DB else null)

    fun levelDb(track: Track): Double = levelDb(track.source, track.sourceId)

    /** listens to a song whose source doesn't say how loud it is; null when that's known */
    internal fun listenerFor(source: TrackSource, sourceId: String, sampleRate: Int): LoudnessListener? =
        if (!source.isHeard || loudness.contains(sourceId)) null else LoudnessListener(sampleRate.toDouble(), isSong = source != TrackSource.Station)

    /** called on the audio thread: a better guess at how loud a song is */
    internal fun heard(sourceId: String, db: Double, keep: Boolean) {
        found[sourceId] = db.toFloat()
        if (keep) scope.launch {
            // a few hundred are enough: the oldest aren't known, so it starts over
            if (loudness.all.size > 800) loudness.edit { clear() }
            loudness.edit { putFloat(sourceId, db.toFloat()) }
        }
    }

    /** a source that doesn't say how loud its songs are */
    private val TrackSource.isHeard get() = this != TrackSource.YouTube

    private companion object {
        const val SETTINGS = "settings"
        val FOR_EARS = setOf(
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_HEARING_AID, AudioDeviceInfo.TYPE_BLE_HEADSET,
        )
    }
}

/** the player's usual parts, with the sound shaped on its way out */
@UnstableApi
internal class SoundRenderers(context: Context, private val sound: Sound) : DefaultRenderersFactory(context) {
    private val unpack = Unpack()

    override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink =
        HighResolutionSink(DefaultAudioSink.Builder(context).setAudioProcessorChain(SoundProcessors(sound, unpack)).build(), unpack)

    override fun buildAudioRenderers(
        context: Context, extensionRendererMode: Int, mediaCodecSelector: MediaCodecSelector, enableDecoderFallback: Boolean, audioSink: AudioSink, eventHandler: Handler,
        eventListener: AudioRendererEventListener, out: ArrayList<Renderer>,
    ) {
        out += WholeAudioRenderer(context, codecAdapterFactory, mediaCodecSelector, enableDecoderFallback, eventHandler, eventListener, audioSink)
    }
}

/**
 * Speed first, then everything else, so the reverb rings and the limiter holds as they should whatever
 * the speed. Speed with the key kept is Media3's Sonic; like a record, it's [RecordSpeed].
 */
@UnstableApi
private class SoundProcessors(sound: Sound, private val unpack: Unpack) : AudioProcessorChain {
    private val keepsKey = SonicAudioProcessor()
    private val shaper = SoundProcessor(sound)

    override fun getAudioProcessors(): Array<AudioProcessor> = arrayOf(unpack, keepsKey, shaper)

    override fun applyPlaybackParameters(parameters: PlaybackParameters): PlaybackParameters {
        val record = parameters.speed == parameters.pitch
        keepsKey.setSpeed(if (record) 1f else parameters.speed)
        keepsKey.setPitch(if (record) 1f else parameters.pitch)
        shaper.record = if (record) parameters.speed.toDouble() else 1.0
        shaper.songSpeed = if (record) 1.0 else parameters.speed.toDouble()
        return parameters
    }

    override fun applySkipSilenceEnabled(enabled: Boolean): Boolean = false

    override fun getMediaDuration(playoutDuration: Long): Long =
        if (keepsKey.isActive) keepsKey.getMediaDuration(playoutDuration) else (playoutDuration * shaper.record).toLong()

    override fun getSkippedOutputFrameCount(): Long = 0
}

/** the sound chain (core/SoundChain.kt) in the player's own pipeline, on its playback thread */
@UnstableApi
private class SoundProcessor(private val sound: Sound) : BaseAudioProcessor() {
    /** how fast it's played, like a record */
    var record = 1.0
    /** how much of the song goes by in a second of what comes in here: not 1 when Sonic has been at it */
    var songSpeed = 1.0

    private val speeder = RecordSpeed()
    private var chain: SoundChain? = null
    private val left = FloatArray(PIECE)
    private val right = FloatArray(PIECE)
    /** the last song to come through here ended, and the next follows it */
    private var follows = false
    private var song = 0
    private var songId = ""
    /** how loud the song is, heard from the song itself when its source doesn't say */
    private var listener: LoudnessListener? = null
    /** where in the song the next piece starts */
    private var atUs = 0.0

    override fun onConfigure(format: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (format.encoding != C.ENCODING_PCM_16BIT && format.encoding != C.ENCODING_PCM_FLOAT) throw AudioProcessor.UnhandledAudioFormatException(format)
        // more than two speakers' worth plays as it is
        if (format.channelCount > 2) return AudioProcessor.AudioFormat.NOT_SET
        sound.playsAt(format.sampleRate)
        return AudioProcessor.AudioFormat(format.sampleRate, format.channelCount, C.ENCODING_PCM_FLOAT)
    }

    override fun onFlush(metadata: AudioProcessor.StreamMetadata) {
        val format = inputAudioFormat
        if (format.sampleRate <= 0) return
        // counted in the time that reaches this processor, which Sonic has made shorter or longer
        atUs = metadata.positionOffsetUs * songSpeed
        val found = songOf(metadata)
        val starts = found != null && found.second != songId
        if (found != null) {
            source = found.first
            songId = found.second
            song = songId.hashCode()
        }
        if (starts) listener = sound.listenerFor(source, songId, format.sampleRate)
        val level = sound.levelDb(source, songId)
        val current = chain
        if (current == null || current.sampleRate != format.sampleRate.toDouble() || current.channels != format.channelCount) {
            chain = SoundChain(format.sampleRate.toDouble(), format.channelCount, sound.controls, level)
            speeder.reset()
        } else {
            current.setSongLevel(level, starts)
            // after a jump, what came before has nothing to do with what comes next
            if (!follows) speeder.reset()
        }
        speeder.speed = record
        follows = false
    }

    private var source = TrackSource.YouTube

    /** the song a stream is, by its address: vyse://yt/<id> */
    private fun songOf(metadata: AudioProcessor.StreamMetadata): Pair<TrackSource, String>? {
        val uid = metadata.periodUid ?: return null
        val period = metadata.timeline.getIndexOfPeriod(uid)
        if (period == C.INDEX_UNSET) return null
        val window = metadata.timeline.getPeriod(period, Timeline.Period()).windowIndex
        return metadata.timeline.getWindow(window, Timeline.Window()).mediaItem.localConfiguration?.uri?.source()
    }

    override fun onQueueEndOfStream() {
        follows = true
    }

    override fun onReset() {
        chain = null
        speeder.reset()
        follows = false
        songId = ""
        listener = null
    }

    override fun queueInput(input: ByteBuffer) {
        val chain = chain ?: return
        val stereo = inputAudioFormat.channelCount == 2
        val floats = inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT
        val frames = input.remaining() / inputAudioFormat.bytesPerFrame
        if (frames == 0) return
        input.order(ByteOrder.nativeOrder())
        val most = if (record == 1.0) frames else (frames / record).toInt() + 72
        val output = replaceOutputBuffer(most * outputAudioFormat.bytesPerFrame)
        var done = 0
        while (done < frames) {
            val count = min(PIECE, frames - done)
            if (floats) {
                for (i in 0 until count) {
                    left[i] = input.getFloat()
                    right[i] = if (stereo) input.getFloat() else left[i]
                }
            } else {
                for (i in 0 until count) {
                    left[i] = input.getShort() * TO_FLOAT
                    right[i] = if (stereo) input.getShort() * TO_FLOAT else left[i]
                }
            }
            listener?.let {
                if (it.add(left, right, count)) {
                    sound.heard(songId, it.db, keep = it.worthKeeping)
                    chain.setSongLevel(sound.levelDb(source, songId), songStarts = false, slowly = true)
                }
                if (it.settled) listener = null
            }
            if (record == 1.0) {
                shape(chain, left, right, count, stereo, output)
            } else {
                speeder.process(left, right, count)
                shape(chain, speeder.outL, speeder.outR, speeder.came, stereo, output)
            }
            atUs += count * 1e6 / inputAudioFormat.sampleRate * songSpeed
            done += count
        }
        output.flip()
    }

    private fun shape(chain: SoundChain, l: FloatArray, r: FloatArray, count: Int, stereo: Boolean, output: ByteBuffer) {
        chain.process(l, r, count)
        if (chain.takeLevels()) sound.meter.add(song, atUs.toLong(), chain.lastRms, chain.lastBass)
        for (i in 0 until count) {
            output.putFloat(l[i])
            if (stereo) output.putFloat(r[i])
        }
    }

    private companion object {
        const val PIECE = 1024
        const val TO_FLOAT = 1f / 32768f
    }
}
