package app.encore.player.ui.liquid

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * The lava over the whole screen; touches go through it. There's a sheet of it over everything, and small ones over the dock,
 * the play button and the seek bar, which are all that's drawn while only the pieces there move.
 */
@Composable
fun LiquidLayer(liquid: Liquid, modifier: Modifier = Modifier) {
    val painter = LocalLiquidPainter.current
    val density = LocalDensity.current.density
    LaunchedEffect(liquid) { liquid.run() }
    Box(modifier.fillMaxSize().onSizeChanged { liquid.resize(Size(it.width / density, it.height / density)) }) {
        // all of the screen is drawn a little softer than the small pieces, which stay on screen
        val shrink = max(1f, density / 2f)
        Spacer(
            Modifier
                .layout { measurable, constraints ->
                    val on = liquid.whole.on
                    val w = if (on) ceil(constraints.maxWidth / shrink).toInt() else 0
                    val h = if (on) ceil(constraints.maxHeight / shrink).toInt() else 0
                    val placeable = measurable.measure(Constraints.fixed(w, h))
                    layout(constraints.maxWidth, constraints.maxHeight) { placeable.place(0, 0) }
                }
                .graphicsLayer {
                    scaleX = shrink
                    scaleY = shrink
                    transformOrigin = TransformOrigin(0f, 0f)
                    compositingStrategy = CompositingStrategy.Offscreen
                }
                .drawBehind {
                    liquid.whole.frame
                    if (liquid.whole.on && size.width > 0) with(painter) { paint(liquid.whole.scene, Offset.Zero, size, density / shrink) }
                },
        )
        for (sheet in liquid.sheets) {
            Spacer(
                Modifier
                    .layout { measurable, constraints ->
                        val px = if (sheet.on) sheet.region.inPixels(density) else Rect.Zero
                        val placeable = measurable.measure(Constraints.fixed(px.width.roundToInt(), px.height.roundToInt()))
                        layout(constraints.maxWidth, constraints.maxHeight) { placeable.place(px.left.roundToInt(), px.top.roundToInt()) }
                    }
                    // kept as a picture, so a page scrolling beside it doesn't have it drawn again
                    .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                    .drawBehind {
                        sheet.frame
                        if (sheet.on && size.width > 0) with(painter) { paint(sheet.scene, sheet.region.inPixels(density).topLeft / density, size, density) }
                    },
            )
        }
    }
}

/** in whole pixels */
private fun Rect.inPixels(density: Float) = Rect(floor(left * density), floor(top * density), ceil(right * density), ceil(bottom * density))
