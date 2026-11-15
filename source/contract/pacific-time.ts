export function pacificTime(epoch = Math.floor(Date.now() / 1000), precision: "seconds" | "milliseconds" = "seconds"): string {
  const instant = new Date(epoch * 1000);
  const parts = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "longOffset", hourCycle: "h23" })
    .formatToParts(instant);
  const part = (name: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === name)!.value;
  const offset = part("timeZoneName").replace("GMT", "").replace("−", "-");
  const fraction = precision === "milliseconds" ? `.${String(instant.getUTCMilliseconds()).padStart(3, "0")}` : "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}${fraction}${offset}`;
}
