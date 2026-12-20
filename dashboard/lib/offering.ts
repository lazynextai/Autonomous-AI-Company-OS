// Public positioning is independent of any company's private maintenance rows.
type Offer = { name: string; mission: string; work: string; proposal: string };
export const offering = JSON.parse(process.env.NEXT_PUBLIC_LAZYNEXT_OFFER!) as Offer;
