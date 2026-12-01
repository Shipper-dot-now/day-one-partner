/**
 * Real companies that grew through affiliates, shown beside the auth forms.
 * Points are published MRR milestones (month 0 = first customer or launch);
 * each study links to its full write-up on the marketing site.
 */
export type CaseStudy = {
  slug: string;
  name: string;
  title: string;
  stat: string;
  statLabel: string;
  /** Month the affiliate program went live, counted like `points`. */
  affiliatesMonth: number | null;
  points: { month: number; mrr: number }[];
  from: string;
  to: string;
  /** Months that would have cost $0 on Day 1 Partner. */
  free: string;
  /** Company logo, served from the app's public folder. */
  logo: string;
  /** Full write-up on the marketing site. */
  href: string;
};

const site = "https://dayonepartner.com/case-studies";

export const caseStudies: CaseStudy[] = [
  {
    slug: "postiz",
    name: "Postiz",
    title: "11 months under $10k MRR. Now $489k.",
    stat: "$489k MRR",
    statLabel: "Nov 2026, Stripe-verified, 30% lifetime to affiliates",
    affiliatesMonth: null,
    points: [
      { month: 0, mrr: 350 },
      { month: 10, mrr: 6523 },
      { month: 11, mrr: 12648 },
      { month: 15, mrr: 15785 },
      { month: 18, mrr: 82076 },
      { month: 21, mrr: 152041 },
      { month: 26, mrr: 489476 },
    ],
    from: "Sep 2024",
    to: "Nov 2026",
    free: "11 months at $0 on Day 1 Partner, until Aug 2025",
    logo: "/case-studies/postiz.png",
    href: `${site}/postiz`,
  },
  {
    slug: "submagic",
    name: "Submagic",
    title: "Affiliates live 30 days after the first customer.",
    stat: "$1.6M a year",
    statLabel: "from 10,000+ affiliates, 20% of an $8M ARR business",
    affiliatesMonth: 1,
    points: [
      { month: 0, mrr: 1000 },
      { month: 3, mrr: 83000 },
      { month: 25, mrr: 667000 },
    ],
    from: "May 2023",
    to: "Jun 2025",
    free: "About 2 months at $0 on Day 1 Partner, until summer 2023",
    logo: "/case-studies/submagic.png",
    href: `${site}/submagic`,
  },
  {
    slug: "heyreach",
    name: "HeyReach",
    title: "Partners live while still under $10k MRR. $3.1M+ brought in since.",
    stat: "$3.1M+",
    statLabel: "from about 3,000 partners, up to 30% recurring",
    affiliatesMonth: 2,
    points: [
      { month: 0, mrr: 1000 },
      { month: 3, mrr: 9500 },
      { month: 10, mrr: 15000 },
      { month: 19, mrr: 166667 },
      { month: 28, mrr: 500000 },
      { month: 33, mrr: 833333 },
      { month: 43, mrr: 1583333 },
    ],
    from: "Mar 2023",
    to: "Oct 2026",
    free: "About 3 months at $0 on Day 1 Partner, until summer 2023",
    logo: "/case-studies/heyreach.png",
    href: `${site}/heyreach`,
  },
  {
    slug: "betterpic",
    name: "BetterPic",
    title:
      "Under $10k a month at first. Now 1 in 4 dollars comes from affiliates.",
    stat: "$77k a month",
    statLabel: "from affiliates, 28% of $275k monthly revenue (Apr 2025)",
    affiliatesMonth: null,
    points: [
      { month: 0, mrr: 1500 },
      { month: 4, mrr: 3000 },
      { month: 6, mrr: 10555 },
      { month: 7, mrr: 20016 },
      { month: 10, mrr: 47000 },
      { month: 12, mrr: 114000 },
      { month: 16, mrr: 275000 },
    ],
    from: "Dec 2023",
    to: "Apr 2025",
    free: "6 months at $0 on Day 1 Partner, until Jun 2024",
    logo: "/case-studies/betterpic.png",
    href: `${site}/betterpic`,
  },
  {
    slug: "outrank",
    name: "Outrank",
    title: "From $300 MRR to $300k+, paying affiliates 30% for life.",
    stat: "$300k+ MRR",
    statLabel: "15 months after relaunch (Apr 2026)",
    affiliatesMonth: null,
    points: [
      { month: 0, mrr: 300 },
      { month: 2, mrr: 10000 },
      { month: 4, mrr: 40000 },
      { month: 5, mrr: 60000 },
      { month: 9, mrr: 200000 },
      { month: 15, mrr: 300000 },
    ],
    from: "Jan 2025",
    to: "Apr 2026",
    free: "2 months at $0 on Day 1 Partner, until Mar 2025",
    logo: "/case-studies/outrank.png",
    href: `${site}/outrank`,
  },
  {
    slug: "aragon",
    name: "Aragon",
    title:
      "Affiliates in the first spring. Over half of revenue within months.",
    stat: "50%+",
    statLabel:
      "of revenue from 1,900+ affiliates within months, $10M ARR by 2025",
    affiliatesMonth: 2,
    points: [
      { month: 0, mrr: 3000 },
      { month: 1, mrr: 2000 },
      { month: 2, mrr: 25000 },
      { month: 3, mrr: 50000 },
      { month: 5, mrr: 180000 },
      { month: 24, mrr: 833333 },
    ],
    from: "Feb 2023",
    to: "Feb 2025",
    free: "2 months at $0 on Day 1 Partner, until Apr 2023",
    logo: "/case-studies/aragon.png",
    href: `${site}/aragon`,
  },
  {
    slug: "reachinbox",
    name: "ReachInbox",
    title: "Affiliates brought in about a third of all customers.",
    stat: "1 in 3",
    statLabel: "customers from affiliates, $6M ARR in about 18 months",
    affiliatesMonth: null,
    points: [
      { month: 0, mrr: 1000 },
      { month: 5, mrr: 83333 },
      { month: 11, mrr: 500000 },
    ],
    from: "Jun 2024",
    to: "May 2025",
    free: "At least 6 months at $0 on Day 1 Partner, from Dec 2023",
    logo: "/case-studies/reachinbox.png",
    href: `${site}/reachinbox`,
  },
];
