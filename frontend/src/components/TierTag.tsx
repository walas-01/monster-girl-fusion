import type { JSX } from "react/jsx-runtime"

export function TierTag({tier}:{tier:string}):JSX.Element{

  let bgColor:string

  switch (tier) {
    case 'S':
      bgColor = "bg-amber-500"
      break
    case 'A':
      bgColor = "bg-purple-500"
      break
    case 'B':
      bgColor = "bg-blue-500"
      break;
    case 'C':
      bgColor = "bg-cyan-500"
      break;
    case 'D':
      bgColor = "bg-yellow-400"
      break
    case 'E':
      bgColor = "bg-lime-500"
      break
    case 'F':
      bgColor = "bg-red-500"
      break;
    default:
      bgColor = "bg-red-500"
  }

  return(
    <span className={`rounded ${bgColor} px-2 font-bold text-slate-950`}>{tier}</span>
  )
}
