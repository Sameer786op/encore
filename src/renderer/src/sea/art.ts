import type { Art } from "./pictures";

// What stands over the lake: a song's cover, or a note where the file has none.

function glow(ctx: CanvasRenderingContext2D, s: number, x: number, y: number, r: number, colour: string, edge: string): void {
  const g = ctx.createRadialGradient(x * s, y * s, 0, x * s, y * s, r * s);
  g.addColorStop(0, colour);
  g.addColorStop(1, edge);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
}

const NOTE = "M36 74 V28 L82 17 V63 M36 74 A12 9.5 0 1 1 36 73.9 M82 63 A12 9.5 0 1 1 82 62.9";

export const songArt = (artwork: string | undefined): Art => (artwork ? { src: artwork } : noteArt());

/** a note over a pool of lava */
function noteArt(): Art {
  const css = getComputedStyle(document.documentElement);
  const [skin, body, hot, core] = [1, 2, 3, 4].map((n) => css.getPropertyValue(`--lava-${n}`).trim() || "#ff662b");
  return {
    draw: {
      key: `sign:note:${body}`,
      async paint(ctx, s) {
        ctx.fillStyle = skin;
        ctx.fillRect(0, 0, s, s);
        glow(ctx, s, 0.5, 1.12, 1, body, "transparent");
        glow(ctx, s, 0.6, 1.16, 0.66, hot, "transparent");
        const lit = ctx.createLinearGradient(0, 10, 0, 90);
        lit.addColorStop(0, "#ffffff");
        lit.addColorStop(1, core);
        ctx.translate(s * 0.28, s * 0.29);
        ctx.scale((s * 0.44) / 100, (s * 0.44) / 100);
        ctx.shadowColor = "rgba(0,0,0,.6)";
        ctx.shadowBlur = s * 0.03;
        ctx.shadowOffsetY = s * 0.015;
        ctx.strokeStyle = lit;
        ctx.lineWidth = 9;
        ctx.lineCap = "round";
        ctx.stroke(new Path2D(NOTE));
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      },
    },
  };
}
