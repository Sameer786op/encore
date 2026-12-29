package app.encore.player.playback

import android.content.Context
import android.media.AudioFormat
import android.media.MediaFormat
import android.os.Build
import android.os.Handler
import android.util.Log
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import androidx.media3.decoder.DecoderInputBuffer
import androidx.media3.exoplayer.audio.AudioRendererEventListener
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import androidx.media3.exoplayer.audio.MediaCodecAudioRenderer
import androidx.media3.exoplayer.mediacodec.MediaCodecAdapter
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import java.nio.ByteBuffer
import java.nio.ByteOrder

// Files finer than a CD, whole. Media3's way out turns everything into 16 bits before the sound is shaped, and its other
// way, which keeps every bit, leaves the shaping out. So 24-bit, 32-bit and float sound goes through the first one in
// disguise: as 16-bit sound with more channels, which it leaves alone, and the first piece of our chain reads it back.

@UnstableApi
internal class HighResolutionSink(sink: AudioSink, private val unpack: Unpack) : ForwardingAudioSink(sink) {
    override fun configure(audioSinkConfig: AudioSink.AudioSinkConfig) {
        val format = audioSinkConfig.format
        Log.i("VyseSound", "sound at ${format.sampleRate} Hz, ${Util.getByteDepth(format.pcmEncoding) * 8} bits")
        val frame = when (format.pcmEncoding) {
            C.ENCODING_PCM_24BIT -> 3
            C.ENCODING_PCM_32BIT, C.ENCODING_PCM_FLOAT -> 4
            else -> 0
        } * format.channelCount
        // one channel at 24 bits doesn't come out even
        if (format.sampleMimeType != MimeTypes.AUDIO_RAW || frame == 0 || frame % 2 != 0 || format.channelCount > 2) {
            unpack.next = null
            return super.configure(audioSinkConfig)
        }
        unpack.next = AudioProcessor.AudioFormat(format.sampleRate, format.channelCount, format.pcmEncoding)
        val disguised = format.buildUpon().setPcmEncoding(C.ENCODING_PCM_16BIT).setChannelCount(frame / 2).setChannelMask(Format.NO_VALUE).build()
        super.configure(
            AudioSink.AudioSinkConfig.Builder(disguised).setTimeline(audioSinkConfig.timeline).setMediaPeriodId(audioSinkConfig.mediaPeriodId)
                .setOutputChannelMapping(audioSinkConfig.outputChannelMapping).build(),
        )
    }
}

/** reads disguised sound back into what it was, as floats, which hold 24 bits exactly */
@UnstableApi
internal class Unpack : BaseAudioProcessor() {
    /** what the sound that's being set up really is; null when it's what it says */
    var next: AudioProcessor.AudioFormat? = null
    private var pending: AudioProcessor.AudioFormat? = null
    private var real: AudioProcessor.AudioFormat? = null

    override fun onConfigure(format: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        val truly = next
        pending = truly
        return if (truly == null) AudioProcessor.AudioFormat.NOT_SET else AudioProcessor.AudioFormat(truly.sampleRate, truly.channelCount, C.ENCODING_PCM_FLOAT)
    }

    override fun onFlush(metadata: AudioProcessor.StreamMetadata) {
        real = pending
    }

    override fun onReset() {
        next = null
        pending = null
        real = null
    }

    override fun queueInput(input: ByteBuffer) {
        val encoding = real?.encoding ?: return
        if (!input.hasRemaining()) return
        input.order(ByteOrder.nativeOrder())
        val width = if (encoding == C.ENCODING_PCM_24BIT) 3 else 4
        val samples = input.remaining() / width
        val output = replaceOutputBuffer(samples * 4)
        when (encoding) {
            C.ENCODING_PCM_24BIT -> {
                var at = input.position()
                repeat(samples) {
                    val value = (input.get(at).toInt() and 0xff) or ((input.get(at + 1).toInt() and 0xff) shl 8) or (input.get(at + 2).toInt() shl 16)
                    output.putFloat(value * OF_24)
                    at += 3
                }
                input.position(input.limit())
            }
            C.ENCODING_PCM_32BIT -> repeat(samples) { output.putFloat(input.getInt() * OF_32) }
            else -> output.put(input)
        }
        output.flip()
    }

    private companion object {
        const val OF_24 = 1f / 8_388_608f
        const val OF_32 = 1f / 2_147_483_648f
    }
}

/** the phone's decoders, with FLAC's asked for all its bits (16 is what they give otherwise) */
@UnstableApi
internal class WholeAudioRenderer(
    context: Context, adapter: MediaCodecAdapter.Factory, selector: MediaCodecSelector, fallback: Boolean, handler: Handler, listener: AudioRendererEventListener, sink: AudioSink, private val sound: Sound,
) : MediaCodecAudioRenderer(context, adapter, selector, fallback, handler, listener, sink) {
    /** the moment the last of the sound read so far belongs to */
    private var lastRead = 0L

    override fun onQueueInputBuffer(buffer: DecoderInputBuffer) {
        super.onQueueInputBuffer(buffer)
        lastRead = buffer.timeUs
    }

    /**
     * The player hands over the next song only once this one is within ten seconds of its end, and for a long crossfade it's
     * needed sooner: with the whole song read and its end held back, it's told for a moment that it's that far already.
     */
    override fun getPositionUs(): Long {
        val at = super.getPositionUs()
        val early = sound.holding && hasReadStreamToEnd() && lastRead - at > HANDED_OVER_US
        sound.hurrying = early
        return if (early) lastRead - HANDED_OVER_US else at
    }

    private companion object {
        const val HANDED_OVER_US = 8_500_000L
    }

    override fun getMediaFormat(format: Format, codecMimeType: String, codecMaxInputSize: Int, codecOperatingRate: Float): MediaFormat =
        super.getMediaFormat(format, codecMimeType, codecMaxInputSize, codecOperatingRate).also {
            if (format.sampleMimeType == MimeTypes.AUDIO_FLAC && format.channelCount <= 2) it.setInteger(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_FLOAT)
        }
}
