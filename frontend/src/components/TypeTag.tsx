import type { JSX } from "react/jsx-runtime";

type MonsterType =
  | "fur"
  | "quills"
  | "feathers"
  | "synthetic"
  | "normal"
  | "slime"
  | "scales";

type TagConfig = {
  textColor:string;
  borderColor:string;
  bgColor: string;
  icon: string;
};

const monsterTagConfig: Record<MonsterType, TagConfig> = {
  fur: {
    textColor: "text-orange-300",
    borderColor: "border-orange-800",
    bgColor: "bg-orange-950",
    icon: "/icons/icon_type_fur.png",
  },
  quills: {
    textColor: "text-lime-300",
    borderColor: "border-lime-700",
    bgColor: "bg-lime-950",
    icon: "/icons/icon_type_quills.png",
  },
  feathers: {
    textColor: "text-sky-200",
    borderColor: "border-sky-500",
    bgColor: "bg-sky-750",
    icon: "/icons/icon_type_feather.png",
  },
  synthetic: {
    textColor: "",
    borderColor: "orange-600",
    bgColor: "bg-gray-700",
    icon: "/icons/icon_type_synthetic.png",
  },
  normal: {
    textColor: "text-slate-300",
    borderColor: "border-slate-500",
    bgColor: "bg-slate-800",
    icon: "/icons/icon_type_normal.png",
  },
  slime: {
    textColor: "text-pink-200",
    borderColor: "border-pink-700",
    bgColor: "bg-pink-950",
    icon: "/icons/icon_type_slime.png",
  },
  scales: {
    textColor: "text-teal-200",
    borderColor: "border-teal-600",
    bgColor: "bg-teal-950",
    icon: "/icons/icon_type_scales.png",
  },
};

export function TypeTag({ type, label }: { type: string; label: string }): JSX.Element {
  if (!Object.hasOwn(monsterTagConfig, type)) {
    return <span>{label}</span>;
  }

  const { textColor,borderColor,bgColor, icon } = monsterTagConfig[type as MonsterType];

  return (
    <div className={`${bgColor} ${textColor} ${borderColor} border text-xs flex items-center gap-1 rounded-full px-2 py-1 `}>
      <img src={icon} alt="" className="size-3"/>
      <span className="capitalize">{label}</span>
    </div>
  );
}