import { formatDay } from "./corralRows";

interface DayHeaderRowProps {
  day: Date;
  style: React.CSSProperties;
}

export default function DayHeaderRow({ day, style }: DayHeaderRowProps) {
  return (
    <div className="CorralTab-dayHeader" role="row" style={style}>
      <div role="rowheader">{formatDay(day)}</div>
    </div>
  );
}
