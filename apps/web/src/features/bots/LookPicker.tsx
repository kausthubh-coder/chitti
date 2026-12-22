import { ACCESSORIES, type Accessory } from "@chitti/core/accessories.logic";
import { BotColor } from "@chitti/core/protocol";
import type { Look } from "@chitti/core/readyBots.logic";
import { BlobFace } from "../../ui/Avatar";

const SHAPES = [0, 1, 2];
const WEARS = [null, ...(Object.keys(ACCESSORIES) as Accessory[])];

export function LookPicker({ look, onPick }: { look: Look; onPick: (look: Look) => void }) {
  return (
    <div className="gcard lookpick">
      <fieldset className="swatches">
        <legend className="sr">Color</legend>
        {BotColor.options.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={color}
            aria-pressed={color === look.color}
            style={{ ["--c" as string]: `var(--${color})` }}
            onClick={() => onPick({ ...look, color })}
          />
        ))}
      </fieldset>
      <fieldset className="shapes">
        <legend className="sr">Shape</legend>
        {SHAPES.map((blob) => (
          <button
            key={blob}
            type="button"
            aria-label={`Shape ${blob + 1}`}
            aria-pressed={blob === look.blob}
            onClick={() => onPick({ ...look, blob })}
          >
            <BlobFace blob={blob} color={look.color} face="resting" size={42} />
          </button>
        ))}
      </fieldset>
      <fieldset className="wears">
        <legend className="sr">Wears</legend>
        {WEARS.map((accessory) => (
          <button
            key={accessory ?? "nothing"}
            type="button"
            title={accessory ? ACCESSORIES[accessory].label : "Nothing"}
            aria-label={accessory ? ACCESSORIES[accessory].label : "Nothing"}
            aria-pressed={accessory === look.accessory}
            onClick={() => onPick({ ...look, accessory })}
          >
            <BlobFace blob={look.blob} color={look.color} accessory={accessory} face="resting" size={42} />
          </button>
        ))}
      </fieldset>
    </div>
  );
}
