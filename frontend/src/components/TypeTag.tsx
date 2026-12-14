import type { JSX } from "react/jsx-runtime";

type MonsterType =
  | "fur"
  | "quills"
  | "wings"
  | "synthetic"
  | "normal"
  | "slime"
  | "scales"
  | "unknown";

type TagConfig = {
  textColor:string;
  borderColor:string;
  iconColor:string;
  bgColor: string;
  icon: string;
};

const monsterTagConfig: Record<MonsterType, TagConfig> = {
  fur: {
    textColor: "text-amber-400",
    borderColor: "border-amber-800",
    iconColor: "bg-amber-400",
    bgColor: "",
    icon: "/icons/icon_type_fur.png",
  },
  quills: {
    textColor: "text-lime-400",
    borderColor: "border-lime-700",
    iconColor: "bg-lime-400",
    bgColor: "",
    icon: "/icons/icon_type_quills.png",
  },
  wings: {
    textColor: "text-sky-200",
    borderColor: "border-sky-500",
    iconColor: "bg-sky-500",
    bgColor: "",
    icon: "/icons/icon_type_feather.png",
  },
  synthetic: {
    textColor: "text-indigo-200",
    borderColor: "border-indigo-700",
    iconColor: "bg-indigo-400",
    bgColor: "",
    icon: "/icons/icon_type_synthetic.png",
  },
  normal: {
    textColor: "text-slate-300",
    borderColor: "border-slate-500",
    iconColor: "bg-slate-300",
    bgColor: "",
    icon: "/icons/icon_type_normal.png",
  },
  slime: {
    textColor: "text-rose-300",
    borderColor: "border-rose-500",
    iconColor: "bg-rose-400",
    bgColor: "",
    icon: "/icons/icon_type_slime.png",
  },
  scales: {
    textColor: "text-teal-300",
    borderColor: "border-teal-600",
    iconColor: "bg-teal-600",
    bgColor: "",
    icon: "/icons/icon_type_scales.png",
  },
  unknown: {
    textColor: "text-slate-300",
    borderColor: "border-slate-500",
    iconColor: "bg-slate-500",
    bgColor: "",
    icon: "/icons/icon_type_normal.png",
  },
};

export function TypeTag({ type, label,textVisible }: { type: string; label: string, textVisible: boolean }): JSX.Element {
  if (!Object.hasOwn(monsterTagConfig, type)) {
    return <span>{label}</span>;
  }

  const { textColor,borderColor,iconColor,bgColor, icon } = monsterTagConfig[type as MonsterType];

  return (
    <div className={`${bgColor} ${textColor} ${borderColor} border-2 text-xs flex items-center gap-1 rounded-full px-2 py-1 `}>
      <span aria-hidden="true" className={`${iconColor} shrink-0 ${textVisible ? 'size-4' : 'size-4 md:size-3'}`} style={{ mask: `url(${icon}) center / contain no-repeat` }} />
      <span className={textVisible ? 'capitalize' : 'sr-only capitalize md:not-sr-only'}>{label}</span>
      
    </div>
  );
}
