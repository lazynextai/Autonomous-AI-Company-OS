// One-off review packages in one illustrative month. Use integer cents,
// whole minutes and basis points. Round delivery labour up and the buyer's
// available value down. No rounding of ratios before making a comparison.
const scale = 10000n;
const up = (n, d) => (n + d - 1n) / d;
const maximum = (a,b) => a > b ? a : b;
const minimum = (a,b) => a < b ? a : b;
const bounds = {
  fee:[1,100000000], rate:[0,10000000], saved:[0,60000], benefit:[0,100000000],
  share:[0,10000], effort:[1,60000], cost:[0,10000000], other:[0,100000000],
  card:[0,10000], refund:[0,10000], sales:[0,100000], available:[0,10000000],
  win:[0,100000000], overhead:[0,10000000000], gross:[0,10000], operating:[0,10000],
};
export function priceWindow(values) {
  const safe = {};
  for (const [k,[min,max]] of Object.entries(bounds)) {
    if (!Number.isSafeInteger(values?.[k]) || values[k] < min || values[k] > max)
      throw Error('Check each amount, duration and percentage.');
    safe[k] = BigInt(values[k]);
  }
  const {fee,rate,saved,benefit,share,effort,cost,other,card,refund,sales,
    available,win,overhead,gross,operating} = safe;
  const buyerValue = saved * rate / 60n + benefit;
  const ceiling = buyerValue * (scale - share) / scale;
  const labour = up(effort * cost,60n);
  const direct = labour + other;
  const capacity = available * 60n / effort;
  const delivered = minimum(capacity,sales);
  const net = fee * (scale - refund);
  const contribution = net - fee * card - direct * scale;
  const unit = contribution - win * scale;
  const monthly = delivered * unit - overhead * scale;
  const fraction = goal => (scale - refund) * (scale - goal) - card * scale;
  const grossRoom = fraction(gross), operatingRoom = fraction(operating);
  const need = (total, divisor) => !delivered || !net || divisor < 0n || (!divisor && total > 0n)
    ? null : maximum(1n, total === 0n ? 1n : up(total * scale * scale, divisor));
  const directMin = need(direct, grossRoom);
  const businessMin = need((direct + win) * delivered + overhead, operatingRoom * delivered);
  const floor = directMin === null || businessMin === null ? null : maximum(directMin,businessMin);
  const room = floor === null ? null : ceiling - floor;
  const cap = (fee * grossRoom - other * scale * scale);
  const minutes = cap < 0n || !net ? null : cost ? (cap / (scale * scale)) * 60n / cost : Infinity;
  const breakeven = !overhead ? 0n : unit <= 0n ? null : up(overhead * scale,unit);
  const required = share === scale ? null : up(fee * scale,scale-share);
  // For each side we report a separate test. A tempting gross margin
  // alone does not cover sales work or the fixed costs of the business.
  const status = !sales ? 'no-sales' : sales > delivered ? 'capacity' : !net ? 'no-revenue'
    : room === null || room < 0n ? 'gap'
    : fee > ceiling ? 'buyer' : fee < floor ? 'seller' : 'fits';
  const percent = (num,den) => den ? Number(num * 1000000n / den) / 10000 : null;
  // Do not display a rounded threshold beyond exact cent precision.
  if ([directMin,businessMin,monthly/scale,required,breakeven].some(n =>
      n !== null && (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER))))
    throw Error('Use smaller assumptions.');
  return {
    status, delivered:Number(delivered), unfilled:Number(sales-delivered),
    capacity:Number(capacity), monthly:Number(monthly)/10000,
    grossMargin:delivered ? percent(contribution,net) : null,
    operatingMargin:percent(monthly,net*delivered),
    value:Number(buyerValue), buyerLeft:Number(buyerValue-fee), direct:Number(direct),
    ceiling:Number(ceiling), floor:floor === null ? null : Number(floor),
    operatingFloor:businessMin === null ? null : Number(businessMin),
    grossFloor:directMin === null ? null : Number(directMin),
    extra:required === null ? null : Number(maximum(0n,required-buyerValue)),
    minutes:minutes === null ? null : Number(minutes), breakeven:breakeven === null ? null : Number(breakeven),
  };
}
