import { DIET_LABEL } from "@seiketsu/core/diet-filter";
import { DietMark } from "@/components/diet-mark";
import type { Diet } from "@/lib/types";
import { setDietAction } from "../../menu-actions";

const DIETS = Object.keys(DIET_LABEL) as Diet[];

/** Tap a tag to set it; tap the one that is on to turn it off. */
export function DietSwitch({ target, id, name, value }: { target: "dish" | "option" | "extra"; id: string; name: string; value: Diet | null }) {
  return (
    <form action={setDietAction} className="inline-flex gap-1" role="group" aria-label={`Tag for ${name}`}>
      <input type="hidden" name="target" value={target} />
      <input type="hidden" name="id" value={id} />
      {DIETS.map((d) => {
        const on = value === d;
        return (
          <button
            key={d}
            type="submit"
            name="diet"
            value={on ? "" : d}
            aria-pressed={on}
            className={`inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs ${on ? "border-ink bg-paper font-semibold text-ink" : "border-line text-muted hover:border-ink"}`}
          >
            <span aria-hidden className={`inline-flex ${on ? "" : "opacity-50"}`}><DietMark diet={d} size={12} /></span>
            {DIET_LABEL[d]}
          </button>
        );
      })}
    </form>
  );
}
