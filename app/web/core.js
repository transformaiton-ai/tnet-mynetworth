/* TNet MyNetWorth core: the money model, bank-file reading, duplicate detection and ALO's prompts.
   Pure functions, no page access, so it also runs in Node for tests. */
const Core = (() => {
  'use strict';

  /* ------------------------------------------------------------ basics -- */
  const uid = (p = 'x') => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => iso(new Date());
  const toDate = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
  const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); };
  const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
  const cents = (n) => Math.round(Number(n || 0) * 100);
  const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  /* ---------------------------------------------------------- accounts -- */
  const GROUPS = [
    { id: 'bank', label: 'Banks' }, { id: 'cash', label: 'Cash & gift cards' }, { id: 'credit', label: 'Credit cards' },
    { id: 'loan', label: 'Loans & mortgages' }, { id: 'invest', label: 'Investments' }, { id: 'crypto', label: 'Crypto' },
    { id: 'property', label: 'Home & vehicles' }, { id: 'valuables', label: 'Gold & valuables' }, { id: 'other', label: 'Other' },
  ];
  const TYPES = {
    checking: { label: 'Checking', group: 'bank', side: 'asset', icon: '🏦', tx: true },
    savings: { label: 'Savings', group: 'bank', side: 'asset', icon: '🐷', tx: true, apy: true },
    cash: { label: 'Cash', group: 'cash', side: 'asset', icon: '💵', tx: true },
    giftcard: { label: 'Gift card', group: 'cash', side: 'asset', icon: '🎁', tx: true },
    credit: { label: 'Credit card', group: 'credit', side: 'debt', icon: '💳', tx: true, limit: true },
    loan: { label: 'Loan', group: 'loan', side: 'debt', icon: '📄', tx: true },
    mortgage: { label: 'Mortgage', group: 'loan', side: 'debt', icon: '🏠', tx: true },
    investment: { label: 'Investments', group: 'invest', side: 'asset', icon: '📈', holdings: 'stock' },
    retirement: { label: 'Retirement (401k, IRA)', group: 'invest', side: 'asset', icon: '🌴', holdings: 'stock' },
    crypto: { label: 'Crypto', group: 'crypto', side: 'asset', icon: '🪙', holdings: 'crypto' },
    realestate: { label: 'Home / real estate', group: 'property', side: 'asset', icon: '🏡' },
    vehicle: { label: 'Car / vehicle', group: 'property', side: 'asset', icon: '🚗' },
    metals: { label: 'Gold & silver', group: 'valuables', side: 'asset', icon: '🥇', holdings: 'metal' },
    jewelry: { label: 'Jewelry & watches', group: 'valuables', side: 'asset', icon: '💍' },
    collectibles: { label: 'Collectibles & art', group: 'valuables', side: 'asset', icon: '🖼️' },
    business: { label: 'Business', group: 'other', side: 'asset', icon: '💼' },
    otherAsset: { label: 'Other asset', group: 'other', side: 'asset', icon: '📦' },
    otherDebt: { label: 'Other debt', group: 'loan', side: 'debt', icon: '🧾', tx: true },
  };
  const typeOf = (a) => TYPES[a && a.type] || TYPES.otherAsset;
  const isDebt = (a) => typeOf(a).side === 'debt';

  /** How a signed amount (+ money in, - money out) changes the account's stored balance. */
  const effect = (a, amount) => (isDebt(a) ? -amount : amount);

  function holdingsValue(a) {
    return round2((a.holdings || []).reduce((s, h) => s + (Number(h.qty) || 0) * (Number(h.price) || 0), 0));
  }
  function balanceOf(a) {
    if (typeOf(a).holdings && a.holdings && a.holdings.length) return holdingsValue(a);
    return Number(a.balance) || 0;
  }
  function totals(data) {
    let assets = 0, debts = 0;
    for (const a of data.accounts) {
      if (a.archived) continue;
      const b = balanceOf(a);
      if (isDebt(a)) debts += b; else assets += b;
    }
    return { assets: round2(assets), debts: round2(debts), netWorth: round2(assets - debts) };
  }

  /* -------------------------------------------------------- categories -- */
  const CATEGORIES = [
    { id: 'groceries', name: 'Groceries', emoji: '🛒', group: 'Food', color: '#46e3a0' },
    { id: 'restaurants', name: 'Restaurants & takeout', emoji: '🍔', group: 'Food', color: '#2fc58a' },
    { id: 'coffee', name: 'Coffee & snacks', emoji: '☕', group: 'Food', color: '#7be8c0' },
    { id: 'rent', name: 'Rent & mortgage', emoji: '🏠', group: 'Housing', color: '#5ce8ff' },
    { id: 'utilities', name: 'Utilities', emoji: '💡', group: 'Housing', color: '#3fc7e6' },
    { id: 'phone', name: 'Phone & internet', emoji: '📱', group: 'Housing', color: '#8ef1ff' },
    { id: 'home', name: 'Home & garden', emoji: '🪴', group: 'Housing', color: '#2aa9c9' },
    { id: 'gas', name: 'Gas & fuel', emoji: '⛽', group: 'Transportation', color: '#ffc65c' },
    { id: 'transport', name: 'Rides, transit & parking', emoji: '🚕', group: 'Transportation', color: '#ffd98a' },
    { id: 'auto', name: 'Car payment & care', emoji: '🔧', group: 'Transportation', color: '#e6a93a' },
    { id: 'shopping', name: 'Shopping', emoji: '🛍️', group: 'Shopping', color: '#ff6fae' },
    { id: 'clothing', name: 'Clothing', emoji: '👕', group: 'Shopping', color: '#ff9cc8' },
    { id: 'electronics', name: 'Electronics', emoji: '💻', group: 'Shopping', color: '#e0559a' },
    { id: 'entertainment', name: 'Entertainment', emoji: '🎬', group: 'Fun', color: '#a78bfa' },
    { id: 'games', name: 'Video games', emoji: '🎮', group: 'Fun', color: '#8b6cf6' },
    { id: 'streaming', name: 'Streaming & subscriptions', emoji: '📺', group: 'Fun', color: '#c4b5fd' },
    { id: 'sports', name: 'Sports & fitness', emoji: '🎾', group: 'Fun', color: '#7c5ce0' },
    { id: 'travel', name: 'Travel', emoji: '✈️', group: 'Fun', color: '#b9a4ff' },
    { id: 'health', name: 'Health & pharmacy', emoji: '💊', group: 'Health', color: '#ff8a7a' },
    { id: 'personal', name: 'Personal care', emoji: '💇', group: 'Health', color: '#ffb3a8' },
    { id: 'insurance', name: 'Insurance', emoji: '🛡️', group: 'Bills & fees', color: '#93a3c0' },
    { id: 'fees', name: 'Fees & interest', emoji: '🏦', group: 'Bills & fees', color: '#7d8cab' },
    { id: 'taxes', name: 'Taxes', emoji: '🧾', group: 'Bills & fees', color: '#64748f' },
    { id: 'education', name: 'Education', emoji: '📚', group: 'Family', color: '#ff9f43' },
    { id: 'kids', name: 'Kids', emoji: '🧸', group: 'Family', color: '#ffb877' },
    { id: 'pets', name: 'Pets', emoji: '🐾', group: 'Family', color: '#e08a2e' },
    { id: 'gifts', name: 'Gifts & donations', emoji: '🎁', group: 'Family', color: '#ffcf9e' },
    { id: 'business', name: 'Business expenses', emoji: '💼', group: 'Business', color: '#3b86f0' },
    { id: 'other', name: 'Other spending', emoji: '❔', group: 'Other', color: '#5b6a86' },
    { id: 'salary', name: 'Salary & wages', emoji: '💰', group: 'Income', kind: 'income', color: '#46e3a0' },
    { id: 'business_income', name: 'Business income', emoji: '📊', group: 'Income', kind: 'income', color: '#5ce8ff' },
    { id: 'interest', name: 'Interest & dividends', emoji: '📈', group: 'Income', kind: 'income', color: '#ffc65c' },
    { id: 'refund', name: 'Refunds & cashback', emoji: '↩️', group: 'Income', kind: 'income', color: '#a78bfa' },
    { id: 'other_income', name: 'Other income', emoji: '✨', group: 'Income', kind: 'income', color: '#7be8c0' },
    { id: 'transfer', name: 'Transfer / card payment', emoji: '🔁', group: 'Transfers', kind: 'transfer', color: '#64748f' },
    { id: 'adjustment', name: 'Value change', emoji: '⚖️', group: 'Transfers', kind: 'adjustment', color: '#64748f' },
  ];
  CATEGORIES.forEach((c) => { if (!c.kind) c.kind = 'expense'; });
  const CAT = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));
  const cat = (id) => CAT[id] || CAT.other;
  const kindOf = (t) => (CAT[t.category] ? CAT[t.category].kind : (t.amount >= 0 ? 'income' : 'expense'));
  const EXPENSE_GROUPS = [...new Set(CATEGORIES.filter((c) => c.kind === 'expense').map((c) => c.group))];

  /* Built-in merchant rules (first match wins). Walmart and Target count as food. */
  const R = (re, c, sign) => ({ re, c, sign });
  const MERCHANT_RULES = [
    R(/payment\s*(-|–)?\s*thank|autopay|auto pay|online payment|mobile payment|card ?payment|payment received|pymt|epay|ach pmt|credit card payment|crcardpmt|bill ?pay.*card/i, 'transfer'),
    R(/\b(zelle|venmo|cash app|paypal transfer|online transfer|transfer (to|from)|xfer|internal transfer|withdrawal to|deposit from savings|to savings|from checking|from savings)\b/i, 'transfer'),
    R(/payroll|direct dep|dir dep|salary|paycheck|adp\b|gusto|paychex|wages/i, 'salary', 1),
    R(/interest (paid|earned|payment)|dividend|div\b.*reinv|apy/i, 'interest', 1),
    R(/interest charge|finance charge|late fee|annual fee|foreign transaction|overdraft|nsf fee|atm fee|service fee|monthly fee|maintenance fee/i, 'fees', -1),
    R(/refund|return credit|cash ?back|reward(s)? (credit|redemption)|statement credit/i, 'refund', 1),
    R(/uber\s*\*?\s*eats|doordash|grubhub|postmates|seamless|caviar/i, 'restaurants'),
    R(/costco gas|sam'?s club fuel|shell|exxon|mobil\b|chevron|\bbp\b|sunoco|marathon petro|speedway|valero|citgo|racetrac|race trac|sheetz|wawa|quiktrip|\bqt\b|circle k|76 gas|phillips 66|conoco|arco\b|murphy (usa|express)|pilot|loves travel|fuel|gas station/i, 'gas'),
    R(/amazon prime video|prime video|netflix|spotify|hulu|disney ?\+|disney plus|hbo|max\.com|paramount|peacock|youtube (premium|tv)|apple\.com\/bill|apple music|audible|siriusxm|pandora|crunchyroll|patreon|onlyfans|icloud|google storage|dropbox|chatgpt|openai|anthropic|claude\.ai|grok|x\.ai|perplexity|midjourney|adobe|microsoft 365|office 365/i, 'streaming'),
    R(/gamefly|steam(games|powered)?|valve|playstation|\bpsn\b|sony interactive|xbox|microsoft\*xbox|nintendo|epic games|gamestop|blizzard|riot games|roblox|electronic arts|\bea \*|ubisoft|twitch|humble bundle|razer gold|itch\.io/i, 'games'),
    R(/whole foods|amazon fresh|trader joe|walmart|wal-mart|wm supercenter|target|costco|sam'?s club|kroger|publix|aldi|safeway|albertsons|h-e-b|\bheb\b|wegmans|food lion|sprouts|meijer|winco|winn-dixie|giant eagle|stop & shop|shoprite|hy-vee|ralphs|vons|fry'?s food|smart & final|lidl|piggly|harris teeter|instacart|grocery|supermarket|market basket|fresh market|99 ranch|h mart|save a lot|food 4 less/i, 'groceries'),
    R(/starbucks|dunkin|peet'?s|tim hortons|dutch bros|coffee|espresso|caribou|krispy kreme|cafe\b|café|bakery|donut|smoothie|jamba|tropical smoothie|7-eleven|7 eleven/i, 'coffee'),
    R(/mcdonald|burger king|wendy'?s|taco bell|chipotle|subway|domino|pizza|papa john|little caesar|kfc|chick-fil-a|chickfila|popeyes|panera|five guys|in-n-out|shake shack|sonic drive|arby|jack in the box|del taco|wingstop|buffalo wild|olive garden|applebee|chili'?s|ihop|denny|cracker barrel|outback|red lobster|cheesecake factory|texas roadhouse|panda express|qdoba|jersey mike|jimmy john|firehouse sub|zaxby|raising cane|culver|whataburger|carl'?s jr|hardee|bojangles|restaurant|grill|sushi|ramen|taqueria|bbq|bistro|diner|steakhouse|kitchen|tavern|\bpub\b|\bbar\b|brewing|\btst\*|toast tab|eatery|cantina|noodle|thai|pho|burrito|wings|\bbistro\b/i, 'restaurants'),
    R(/\buber\b|lyft|taxi|\bcab\b|mta\b|metro ?card|transit|parking|park mobile|parkmobile|spothero|toll|sunpass|e-?zpass|fastrak|amtrak|greyhound|bird ride|lime\*/i, 'transport'),
    R(/jiffy lube|autozone|o'?reilly auto|advance auto|pep boys|valvoline|car wash|carwash|tire|midas|meineke|dmv|toyota financial|honda financial|ford credit|ally auto|auto loan|car payment/i, 'auto'),
    R(/delta air|united air|american air|southwest|jetblue|spirit air|frontier air|alaska air|airline|airbnb|vrbo|expedia|booking\.com|hotels\.com|marriott|hilton|hyatt|holiday inn|ihg|best western|motel|hotel|priceline|kayak|hertz|avis|enterprise rent|budget rent|national car|cruise/i, 'travel'),
    R(/amc theat|regal cinema|cinemark|movie|ticketmaster|live nation|stubhub|seatgeek|eventbrite|dave & buster|bowling|topgolf|museum|theme park|disneyland|universal studios|six flags|concert|arcade/i, 'entertainment'),
    R(/dick'?s sporting|academy sports|big 5|rei\b|decathlon|planet fitness|la fitness|24 hour fitness|equinox|crunch fitness|anytime fitness|orangetheory|peloton|\bgym\b|yoga|golf|tennis|sports/i, 'sports'),
    R(/best buy|apple store|apple\.com(?!\/bill)|micro center|b&h photo|newegg|samsung\.com|dell\.com/i, 'electronics'),
    R(/home depot|lowe'?s|ikea|wayfair|bed bath|ace hardware|menards|harbor freight|pottery barn|crate & barrel|williams-sonoma|homegoods|true value|garden/i, 'home'),
    R(/old navy|gap\b|h&m|zara|uniqlo|nike|adidas|foot locker|famous footwear|dsw\b|nordstrom|macy'?s|kohl'?s|tj ?maxx|marshalls|ross stores|burlington|forever 21|american eagle|abercrombie|hollister|lululemon|shein|j\.?crew|banana republic|skechers/i, 'clothing'),
    R(/cvs|walgreens|rite aid|pharmacy|doctor|medical|dental|dentist|hospital|clinic|urgent care|labcorp|quest diag|optometr|vision|kaiser|health/i, 'health'),
    R(/salon|barber|great clips|supercuts|ulta|sephora|spa\b|nail|massage|bath & body/i, 'personal'),
    R(/comcast|xfinity|verizon|at&t|\batt\b|t-mobile|tmobile|sprint|spectrum|cox comm|frontier comm|optimum|mint mobile|cricket|boost mobile|google fi|starlink|internet/i, 'phone'),
    R(/electric|power & light|\bfpl\b|duke energy|pg&e|con ?ed|georgia power|dominion energy|xcel|entergy|water (bill|util|dept)|sewer|utility|utilities|natural gas|gas company|waste management|trash/i, 'utilities'),
    R(/geico|progressive|state farm|allstate|liberty mutual|farmers ins|nationwide|usaa ins|metlife|lemonade|insurance/i, 'insurance'),
    R(/\brent\b|apartment|property mgmt|property management|landlord|mortgage|home loan|hoa\b|homeowners assoc/i, 'rent'),
    R(/chewy|petco|petsmart|\bvet\b|veterinar|animal hosp/i, 'pets'),
    R(/\birs\b|treasury|tax payment|state tax|franchise tax|dept of revenue/i, 'taxes'),
    R(/coursera|udemy|tuition|university|college|school|chegg|masterclass|duolingo|books?\b|barnes & noble/i, 'education'),
    R(/toys r us|kids|child ?care|daycare|babysit|carter'?s/i, 'kids'),
    R(/donation|charity|red cross|gofundme|church|tithe|unicef|salvation army|goodwill/i, 'gifts'),
    R(/amazon|amzn|ebay|etsy|temu|aliexpress|wish\.com|dollar tree|dollar general|family dollar|five below|big lots|michaels|hobby lobby|joann|party city|staples|office depot|\bmarshall/i, 'shopping'),
  ];

  /** Picks a category from the user's own rules, then the built-in merchant list. */
  function categorize(desc, amount, rules) {
    const d = String(desc || '');
    const up = d.toUpperCase();
    for (const r of rules || []) {
      if (r && r.match && up.includes(String(r.match).toUpperCase())) return r.category;
    }
    for (const r of MERCHANT_RULES) {
      if (r.sign && Math.sign(amount) !== r.sign && amount !== 0) continue;
      if (r.re.test(d)) {
        // money back from a store: a refund in that store's category
        return r.c;
      }
    }
    return null;
  }

  // well-known merchants, spelled the way people write them
  const MERCHANT_NAMES = [
    [/\buber\s*\*?\s*eats\b/i, 'Uber Eats'], [/\b(amzn|amazon)\b/i, 'Amazon'], [/\bwal-?mart\b/i, 'Walmart'], [/\bwhole\s*foods\b/i, 'Whole Foods'],
    [/\bnetflix\b/i, 'Netflix'], [/\bspotify\b/i, 'Spotify'], [/\bstarbucks\b/i, 'Starbucks'], [/\btrader\s*joe/i, "Trader Joe's"], [/\bgamefly\b/i, 'GameFly'],
    [/\bsteam(games|powered)?\b/i, 'Steam'], [/\bplaystation\b/i, 'PlayStation'], [/\bxbox\b/i, 'Xbox'], [/\bnintendo\b/i, 'Nintendo'], [/\bchick-?fil-?a\b/i, 'Chick-fil-A'],
    [/\bmcdonald'?s\b/i, "McDonald's"], [/\bdoordash\b/i, 'DoorDash'], [/\bcostco\b/i, 'Costco'], [/\btarget\b/i, 'Target'], [/\bhome\s*depot\b/i, 'Home Depot'],
    [/\bbest\s*buy\b/i, 'Best Buy'], [/\bverizon\b/i, 'Verizon'], [/\bamc\s+theat/i, 'AMC Theatres'], [/\bshell\s+oil\b/i, 'Shell'], [/\bapple\.com/i, 'Apple'],
    [/\bdisney\s*(plus|\+)/i, 'Disney+'], [/\bhulu\b/i, 'Hulu'], [/\blyft\b/i, 'Lyft'], [/\bkroger\b/i, 'Kroger'], [/\bcvs\b/i, 'CVS'], [/\bwalgreens\b/i, 'Walgreens'],
  ];
  /** "SQ *JOES PIZZA #123 MIAMI FL" -> "Joes Pizza" */
  function cleanMerchant(desc) {
    let s = String(desc || '').replace(/\s+/g, ' ').trim();
    for (const [re, name] of MERCHANT_NAMES) if (re.test(s)) return name;
    s = s.replace(/^(purchase authorized on \d\d\/\d\d|debit card purchase|pos debit|pos purchase|checkcard \d{4}|check card|checkcard|recurring|purchase|debit|dbt|pos|card|visa|ach|paypal|dd)\s*[*#:-]?\s*/i, '');
    s = s.replace(/^(sq|tst|sp|pp)\s*\*\s*/i, '');
    s = s.replace(/\s+(#|no\.?\s*)\s*\d+.*$/i, '').replace(/\s+\d{3,}.*$/, '').replace(/\s+[A-Z]{2}\s*$/, '');
    s = s.replace(/\s+(www\.|https?:).*$/i, '').replace(/\*.*$/, '').trim();
    if (!s) s = String(desc || '').trim();
    s = s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Llc|Inc|Co)\b\.?/g, '').trim();
    s = s.replace(/\.(Com|Net|Org|Io)\b/g, (m) => m.toLowerCase()).replace(/\b(\w{2,}) S\b/g, "$1's")
      .replace(/\b(Usa|Atm|Ach|Fpl|Ups|Usps|Irs|Dmv|Bp|Kfc|Ikea|Hbo)\b/g, (m) => m.toUpperCase());
    return s.slice(0, 48);
  }

  /* ------------------------------------------------------------ periods -- */
  function periodRange(key, ref) {
    const t = toDate(ref || today());
    const y = t.getFullYear(), m = t.getMonth();
    const f = (d) => iso(d);
    switch (key) {
      case 'thisMonth': return { from: f(new Date(y, m, 1)), to: f(t), label: `${MONTHS[m]} ${y}` };
      case 'lastMonth': { const s = new Date(y, m - 1, 1); return { from: f(s), to: f(new Date(y, m, 0)), label: `${MONTHS[s.getMonth()]} ${s.getFullYear()}` }; }
      case 'thisYear': return { from: `${y}-01-01`, to: f(t), label: `${y} so far` };
      case 'lastYear': return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, label: String(y - 1) };
      case 'last30': return { from: addDays(f(t), -29), to: f(t), label: 'Last 30 days' };
      case 'last90': return { from: addDays(f(t), -89), to: f(t), label: 'Last 90 days' };
      case 'last12': return { from: f(new Date(y, m - 11, 1)), to: f(t), label: 'Last 12 months' };
      default: return { from: '0000-01-01', to: '9999-12-31', label: 'All time' };
    }
  }
  const monthKey = (date) => String(date).slice(0, 7);
  const monthLabel = (k, short) => { const [y, m] = k.split('-').map(Number); return short ? MONTHS[m - 1].slice(0, 3) : `${MONTHS[m - 1]} ${y}`; };

  /**
   * Adds up money in and out.
   * @param f {{from, to, accountIds?: string[], categories?: string[], groups?: string[], search?: string}}
   */
  function summarize(data, f = {}) {
    const from = f.from || '0000-01-01', to = f.to || '9999-12-31';
    const accs = f.accountIds && f.accountIds.length ? new Set(f.accountIds) : null;
    const cats = f.categories && f.categories.length ? new Set(f.categories) : null;
    const groups = f.groups && f.groups.length ? new Set(f.groups) : null;
    const q = f.search ? String(f.search).toUpperCase() : '';
    const out = { income: 0, expense: 0, count: 0, byCategory: {}, byGroup: {}, byMerchant: {}, byMonth: {}, byAccount: {}, list: [] };
    for (const t of data.transactions) {
      if (t.date < from || t.date > to) continue;
      if (accs && !accs.has(t.accountId)) continue;
      const k = kindOf(t);
      if (k === 'transfer' || k === 'adjustment') continue;
      if (cats && !cats.has(t.category)) continue;
      if (groups && !groups.has(cat(t.category).group)) continue;
      if (q && !(`${t.description} ${t.merchant || ''} ${t.bankDescription || ''} ${t.notes || ''}`.toUpperCase().includes(q))) continue;
      if (f.kind === 'expense' && k !== 'expense') continue;
      if (f.kind === 'income' && k !== 'income') continue;
      const mk = monthKey(t.date);
      const m = out.byMonth[mk] || (out.byMonth[mk] = { income: 0, expense: 0 });
      if (k === 'income') { out.income += t.amount; m.income += t.amount; }
      else {
        const spend = -t.amount;
        out.expense += spend; m.expense += spend;
        out.byCategory[t.category] = (out.byCategory[t.category] || 0) + spend;
        const g = cat(t.category).group;
        out.byGroup[g] = (out.byGroup[g] || 0) + spend;
        const mer = t.merchant || cleanMerchant(t.description);
        out.byMerchant[mer] = (out.byMerchant[mer] || 0) + spend;
        out.byAccount[t.accountId] = (out.byAccount[t.accountId] || 0) + spend;
      }
      out.count++;
      out.list.push(t);
    }
    out.income = round2(out.income); out.expense = round2(out.expense);
    out.list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return out;
  }

  /* ------------------------------------------------------- reading files -- */
  function detectDelimiter(text) {
    const lines = text.split(/\r?\n/).slice(0, 12).join('\n');
    const count = (c) => (lines.match(new RegExp(c === '|' ? '\\|' : c, 'g')) || []).length;
    const c = [[',', count(',')], [';', count(';')], ['\t', count('\t')], ['|', count('|')]].sort((a, b) => b[1] - a[1]);
    return c[0][1] ? c[0][0] : ',';
  }
  function parseCSV(text, delim) {
    text = String(text || '').replace(/^﻿/, '');
    delim = delim || detectDelimiter(text);
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell.trim()); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell.trim()); cell = '';
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
      } else cell += ch;
    }
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
    return rows;
  }

  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  /** Parses many date styles. order: 'MDY' (US, default) or 'DMY'. Returns YYYY-MM-DD or null. */
  function parseDate(s, order = 'MDY', fallbackYear) {
    s = String(s || '').trim();
    if (!s) return null;
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return ok(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (m) {
      let a = +m[1], b = +m[2], y = +m[3];
      if (y < 100) y += 2000;
      if (order === 'DMY' || a > 12) [a, b] = [b, a];
      return ok(y, a, b);
    }
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})$/);
    if (m && fallbackYear) {
      let a = +m[1], b = +m[2];
      if (order === 'DMY' || a > 12) [a, b] = [b, a];
      return ok(fallbackYear, a, b);
    }
    m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/);
    if (m && MON[m[1].slice(0, 4).toLowerCase()] || (m && MON[m[1].slice(0, 3).toLowerCase()])) return ok(+m[3], MON[m[1].slice(0, 4).toLowerCase()] || MON[m[1].slice(0, 3).toLowerCase()], +m[2]);
    m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/);
    if (m && MON[m[2].slice(0, 3).toLowerCase()]) return ok(+m[3], MON[m[2].slice(0, 3).toLowerCase()], +m[1]);
    const d = new Date(s);
    if (!isNaN(d) && d.getFullYear() > 1970) return iso(d);
    return null;
    function ok(y, mo, d) {
      if (!(y > 1970 && y < 2200 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
      return `${y}-${pad(mo)}-${pad(d)}`;
    }
  }

  /** "$1,234.56" / "(12.34)" / "12.34-" / "1.234,56" / "−5" -> number, or null */
  function parseAmount(s) {
    let t = String(s == null ? '' : s).trim();
    if (!t) return null;
    let neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    t = t.replace(/[−–—]/g, '-');
    if (/-\s*$/.test(t)) { neg = !neg; t = t.replace(/-\s*$/, ''); }
    if (/\bCR\b/i.test(t)) t = t.replace(/\bCR\b/i, '');
    if (/\bDR\b/i.test(t)) { neg = !neg; t = t.replace(/\bDR\b/i, ''); }
    t = t.replace(/[$€£¥\s]|USD|EUR/gi, '');
    if (/^-/.test(t)) { neg = !neg; t = t.slice(1); }
    if (/^\+/.test(t)) t = t.slice(1);
    if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t) || /^\d+,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    else t = t.replace(/,/g, '');
    if (!/^\d*\.?\d+$/.test(t)) return null;
    const n = parseFloat(t);
    return Number.isFinite(n) ? (neg ? -n : n) : null;
  }

  const H = {
    date: /^(transaction |trans\.? |posting |posted |post |booking |value |effective )?date$|^date( posted)?$|^fecha$|^datum$/i,
    desc: /description|payee|merchant|^name$|details|memo|narrative|transaction$|^item$|concepto|beschreibung/i,
    amount: /^(transaction )?amount|^amount \(usd\)$|^value$|^importe$|^betrag$|^net amount$/i,
    debit: /debit|withdrawal|money out|paid out|charge(s)?$|^out$|spent/i,
    credit: /credit|deposit|money in|paid in|^in$|received/i,
    balance: /balance|running bal/i,
    type: /^(transaction )?type$|^details$|^dr\/cr$|credit\/debit|debit\/credit/i,
    category: /^category$/i,
  };

  /** Finds the header row and which column holds what. Falls back to guessing from the content. */
  function detectColumns(rows) {
    for (let r = 0; r < Math.min(rows.length, 25); r++) {
      const row = rows[r].map((c) => c.replace(/[^\w /().#-]/g, '').trim());
      const find = (re, skip = []) => row.findIndex((c, i) => !skip.includes(i) && re.test(c));
      const date = find(H.date) >= 0 ? find(H.date) : row.findIndex((c) => /date/i.test(c));
      if (date < 0) continue;
      let desc = find(H.desc, [date]);
      if (row[desc] && /^details$/i.test(row[desc])) { const d2 = find(/description/i, [date, desc]); if (d2 >= 0) desc = d2; }
      const amount = find(H.amount, [date, desc]);
      const debit = amount < 0 ? find(H.debit, [date, desc]) : -1;
      const credit = amount < 0 ? find(H.credit, [date, desc, debit]) : -1;
      if (desc < 0 || (amount < 0 && debit < 0 && credit < 0)) continue;
      const balance = find(H.balance, [date, desc, amount, debit, credit]);
      const type = find(H.type, [date, desc, amount, debit, credit, balance]);
      const category = find(H.category, [date, desc, amount, debit, credit, balance, type]);
      return { headerRow: r, date, desc, amount, debit, credit, balance, type, category, guessed: false };
    }
    return guessColumns(rows);
  }

  function guessColumns(rows) {
    const sample = rows.slice(0, 40);
    const width = Math.max(...sample.map((r) => r.length));
    const score = Array.from({ length: width }, () => ({ date: 0, num: 0, text: 0, len: 0 }));
    sample.forEach((r) => r.forEach((c, i) => {
      if (parseDate(c)) score[i].date++;
      else if (parseAmount(c) !== null) score[i].num++;
      else if (/[a-z]/i.test(c)) { score[i].text++; score[i].len += c.length; }
    }));
    const best = (k, skip = []) => score.map((s, i) => [i, s[k]]).filter(([i]) => !skip.includes(i)).sort((a, b) => b[1] - a[1])[0];
    const d = best('date'), t = best('len', [d && d[0]]), n = best('num', [d && d[0], t && t[0]]);
    if (!d || !t || !n || d[1] < sample.length * 0.6 || n[1] < sample.length * 0.6) return null;
    return { headerRow: -1, date: d[0], desc: t[0], amount: n[0], debit: -1, credit: -1, balance: -1, type: -1, category: -1, guessed: true };
  }

  /**
   * Turns rows into transactions using a column map.
   * @returns {{txns: {date, description, amount, balance?, bankCategory?}[], dateOrder: string, endingBalance: number|null, endingDate: string|null}}
   */
  function rowsToTxns(rows, map) {
    const body = rows.slice(map.headerRow + 1);
    // date order: if any first part > 12 -> DMY
    let order = 'MDY';
    for (const r of body) {
      const m = String(r[map.date] || '').match(/^(\d{1,2})[-/.](\d{1,2})[-/.]/);
      if (m && +m[1] > 12) { order = 'DMY'; break; }
      if (m && +m[2] > 12) break;
    }
    const txns = [];
    for (const r of body) {
      const date = parseDate(r[map.date], order);
      if (!date) continue;
      const description = String(r[map.desc] || '').replace(/\s+/g, ' ').trim();
      let amount = null;
      if (map.amount >= 0) amount = parseAmount(r[map.amount]);
      else {
        const dr = map.debit >= 0 ? parseAmount(r[map.debit]) : null;
        const cr = map.credit >= 0 ? parseAmount(r[map.credit]) : null;
        if (dr === null && cr === null) continue;
        amount = (cr ? Math.abs(cr) : 0) - (dr ? Math.abs(dr) : 0);
      }
      if (amount === null || !description) continue;
      if (map.type >= 0 && amount > 0) {
        const ty = String(r[map.type] || '').toLowerCase();
        if (/^(debit|dr|withdrawal|sale|purchase)$/.test(ty)) amount = -amount;
      }
      const t = { date, description, amount: round2(amount) };
      if (map.balance >= 0) { const b = parseAmount(r[map.balance]); if (b !== null) t.balance = b; }
      if (map.category >= 0 && r[map.category]) t.bankCategory = r[map.category];
      txns.push(t);
    }
    // ending balance = the balance on the newest row
    let endingBalance = null, endingDate = null;
    const withBal = txns.map((t, i) => [t, i]).filter(([t]) => typeof t.balance === 'number');
    if (withBal.length) {
      const newestFirst = txns.length > 1 && txns[0].date > txns[txns.length - 1].date;
      const maxDate = withBal.reduce((m, [t]) => (t.date > m ? t.date : m), '0');
      const cands = withBal.filter(([t]) => t.date === maxDate);
      const pick = newestFirst ? cands[0] : cands[cands.length - 1];
      endingBalance = pick[0].balance; endingDate = maxDate;
    }
    return { txns, dateOrder: order, endingBalance, endingDate };
  }

  const PAYMENT_RE = /payment|autopay|thank you|pymt/i;
  const INCOME_RE = /payroll|direct dep|deposit|salary|interest paid/i;
  /** True when a file's signs look reversed for this account (e.g. Amex, Discover, Apple Card exports). */
  function looksFlipped(txns, accountType) {
    if (!txns.length) return false;
    const debt = TYPES[accountType] && TYPES[accountType].side === 'debt';
    const pay = txns.filter((t) => PAYMENT_RE.test(t.description));
    if (debt && pay.length) return pay.filter((t) => t.amount < 0).length > pay.length / 2;
    const inc = txns.filter((t) => INCOME_RE.test(t.description));
    if (!debt && inc.length) return inc.filter((t) => t.amount < 0).length > inc.length / 2;
    const pos = txns.filter((t) => t.amount > 0).length;
    return debt ? pos > txns.length * 0.75 : false;
  }

  /** Reads a CSV/TSV/pasted table. Returns null if it can't find the columns. */
  function readTable(text) {
    const rows = parseCSV(text);
    if (rows.length < 1) return null;
    const map = detectColumns(rows);
    if (!map) return null;
    const r = rowsToTxns(rows, map);
    if (!r.txns.length) return null;
    return { ...r, map, rows: rows.length };
  }

  /* ------------------------------------------------------ duplicates -- */
  const STOP = new Set(['POS', 'DEBIT', 'CARD', 'PURCHASE', 'CHECKCARD', 'VISA', 'RECURRING', 'THE', 'AND', 'ONLINE', 'WWW', 'COM', 'INC', 'LLC', 'USA', 'PAYMENT', 'ACH', 'AUTHORIZED']);
  function normKey(s) {
    return String(s || '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').split(/\s+/)
      .filter((w) => w && !/^\d{3,}$/.test(w)).join(' ').slice(0, 22);
  }
  function words(s) {
    return new Set(String(s || '').toUpperCase().replace(/[^A-Z ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w)));
  }
  function similar(a, b) {
    const A = words(a), B = words(b);
    if (!A.size || !B.size) return 0;
    let n = 0; A.forEach((w) => { if (B.has(w)) n++; });
    return n / Math.min(A.size, B.size);
  }
  const HAND = new Set(['manual', 'chat', 'receipt']);

  /**
   * Marks each incoming transaction as new, a duplicate of one already saved, or a match for one the user
   * typed in by hand (so the bank's copy doesn't double it).
   * Two real identical purchases on one day are kept: each saved copy cancels only one incoming copy.
   * @returns {Array<{status: 'new'|'dup'|'match', existingId?: string}>} in incoming order
   */
  function dedupe(existing, incoming) {
    const res = incoming.map(() => ({ status: 'new' }));
    const used = new Set();
    // 1) same bank id (Plaid)
    const byExt = new Map(existing.filter((t) => t.externalId).map((t) => [t.externalId, t]));
    incoming.forEach((t, i) => {
      if (t.externalId && byExt.has(t.externalId)) { res[i] = { status: 'dup', existingId: byExt.get(t.externalId).id }; used.add(byExt.get(t.externalId).id); }
    });
    // 2) exact: same day, same cents, same text
    const key = (t) => `${t.date}|${cents(t.amount)}|${normKey(t.bankDescription || t.description)}`;
    const pool = new Map();
    existing.forEach((t) => { if (used.has(t.id)) return; const k = key(t); (pool.get(k) || pool.set(k, []).get(k)).push(t); });
    incoming.forEach((t, i) => {
      if (res[i].status !== 'new') return;
      const list = pool.get(key(t));
      while (list && list.length) {
        const e = list.shift();
        if (used.has(e.id)) continue;
        used.add(e.id); res[i] = { status: 'dup', existingId: e.id };
        break;
      }
    });
    // 3) close: same cents within a few days and similar text, or one the user entered by hand
    incoming.forEach((t, i) => {
      if (res[i].status !== 'new') return;
      let best = null, bestScore = 0;
      for (const e of existing) {
        if (used.has(e.id) || cents(e.amount) !== cents(t.amount)) continue;
        const gap = Math.abs(daysBetween(e.date, t.date));
        const hand = HAND.has(e.source) && !e.bankDescription;
        if (gap > (hand ? 5 : 3)) continue;
        const sim = similar(e.bankDescription || e.description, t.description);
        const score = (hand ? 1 : 0) + sim - gap * 0.05;
        if ((hand || sim >= 0.5) && score > bestScore) { best = e; bestScore = score; }
      }
      if (best) { used.add(best.id); res[i] = { status: HAND.has(best.source) && !best.bankDescription ? 'match' : 'dup', existingId: best.id }; }
    });
    return res;
  }

  /* ------------------------------------------------------------ Plaid -- */
  const PFC = {
    FOOD_AND_DRINK_GROCERIES: 'groceries', FOOD_AND_DRINK_COFFEE: 'coffee', FOOD_AND_DRINK: 'restaurants',
    GENERAL_MERCHANDISE_SUPERSTORES: 'groceries', GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES: 'clothing', GENERAL_MERCHANDISE_ELECTRONICS: 'electronics',
    GENERAL_MERCHANDISE_PET_SUPPLIES: 'pets', GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES: 'gifts', GENERAL_MERCHANDISE_SPORTING_GOODS: 'sports',
    GENERAL_MERCHANDISE_BOOKSTORES_AND_NEWSSTANDS: 'education', GENERAL_MERCHANDISE_PHARMACIES_AND_SUPPLEMENTS: 'health', GENERAL_MERCHANDISE: 'shopping',
    TRANSPORTATION_GAS: 'gas', TRANSPORTATION: 'transport', TRAVEL: 'travel',
    RENT_AND_UTILITIES_RENT: 'rent', RENT_AND_UTILITIES_TELEPHONE: 'phone', RENT_AND_UTILITIES_INTERNET_AND_CABLE: 'phone', RENT_AND_UTILITIES: 'utilities',
    ENTERTAINMENT_VIDEO_GAMES: 'games', ENTERTAINMENT_TV_AND_MOVIES: 'streaming', ENTERTAINMENT_MUSIC_AND_AUDIO: 'streaming', ENTERTAINMENT: 'entertainment',
    PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS: 'sports', PERSONAL_CARE: 'personal', MEDICAL: 'health',
    LOAN_PAYMENTS_CAR_PAYMENT: 'auto', LOAN_PAYMENTS_MORTGAGE_PAYMENT: 'rent', LOAN_PAYMENTS: 'transfer', TRANSFER_IN: 'transfer', TRANSFER_OUT: 'transfer',
    INCOME_DIVIDENDS: 'interest', INCOME_INTEREST_EARNED: 'interest', INCOME_WAGES: 'salary', INCOME: 'other_income',
    BANK_FEES: 'fees', GOVERNMENT_AND_NON_PROFIT_DONATIONS: 'gifts', GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT: 'taxes', GOVERNMENT_AND_NON_PROFIT: 'taxes',
    HOME_IMPROVEMENT: 'home', GENERAL_SERVICES_INSURANCE: 'insurance', GENERAL_SERVICES_EDUCATION: 'education', GENERAL_SERVICES_AUTOMOTIVE: 'auto',
    GENERAL_SERVICES_CHILDCARE: 'kids', GENERAL_SERVICES: 'other',
  };
  function plaidCategory(pfc, amount) {
    if (!pfc) return null;
    const [primary, detailed] = pfc.split('|');
    if (detailed) for (const k of Object.keys(PFC)) if (k.length > primary.length && detailed.startsWith(k)) return PFC[k];
    const c = PFC[primary] || null;
    if (c === 'restaurants' || c === 'shopping') return amount > 0 ? c : c;
    return c;
  }
  function plaidType(type, subtype) {
    if (type === 'credit') return 'credit';
    if (type === 'loan') return subtype === 'mortgage' ? 'mortgage' : 'loan';
    if (type === 'investment' || type === 'brokerage') return /401|ira|retire|roth|403|pension/.test(subtype || '') ? 'retirement' : 'investment';
    if (subtype === 'savings' || subtype === 'cd' || subtype === 'money market') return 'savings';
    return 'checking';
  }

  /* ------------------------------------------- old My Money dashboard -- */
  // keys are the old app's names without spaces, dashes or case ("Credit Card", "credit_card" -> "creditcard")
  const oldKey = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
  const OLD_TYPE = { bank: 'checking', checking: 'checking', savings: 'savings', cash: 'cash', creditcard: 'credit', credit: 'credit', loan: 'loan', mortgage: 'mortgage', crypto: 'crypto', investment: 'investment', investments: 'investment', giftcard: 'giftcard', preciousmetals: 'metals', metals: 'metals', realestate: 'realestate', vehicle: 'vehicle', car: 'vehicle', jewelry: 'jewelry', otherasset: 'otherAsset', otherdebt: 'otherDebt' };
  // the old app's built-in categories, plus names people often made up there ("Credit Card Payment", "Bank Fee")
  const OLD_CAT = {
    restaurants: 'restaurants', food: 'groceries', groceries: 'groceries', housing: 'rent', rent: 'rent', mortgage: 'rent', utilities: 'utilities',
    transportation: 'transport', shopping: 'shopping', health: 'health', entertainment: 'entertainment', business: 'business', kids: 'kids',
    interestincome: 'interest', interest: 'interest', salary: 'salary', salaryincome: 'salary', income: 'other_income', refund: 'refund', refunds: 'refund',
    bankfee: 'fees', fees: 'fees', fee: 'fees', interestfee: 'fees', creditcardpayment: 'transfer', cardpayment: 'transfer', transfer: 'transfer',
    savings: 'transfer', investment: 'transfer', investments: 'transfer', gas: 'gas', travel: 'travel', insurance: 'insurance', education: 'education',
    pets: 'pets', gifts: 'gifts', subscriptions: 'streaming', ai: 'streaming', other: 'other',
  };
  /** Category for one old transaction: its kind first, then the old category's name, then the note. */
  function oldCategory(t, acc, amount) {
    if (t.transferId || t.kind === 'transfer') return 'transfer';
    if (t.kind === 'interest') return isDebt(acc) ? 'fees' : 'interest';
    if (t.kind === 'refund') return 'refund';
    if (t.kind === 'adjustment' && !t.note) return 'adjustment';
    const name = String(t.category || '');
    const known = OLD_CAT[oldKey(name)];
    if (known === 'business' && amount > 0) return 'business_income';
    if (known && known !== 'other') return known;
    if (!known) { // a category the user made up
      if (/trans?fer|trasnfer|payment|saving|invest|zelle|venmo/i.test(name)) return 'transfer';
      if (/\bfees?\b/i.test(name)) return 'fees';
      if (/salary|payroll|paycheck|wage/i.test(name)) return 'salary';
      if (/income|rental/i.test(name)) return 'other_income';
      if (/\b(home|house|pool|lawn|garden|repair|cleaning)\b/i.test(name)) return 'home';
      const byName = categorize(name, amount, []);
      if (byName) return byName;
    }
    return categorize(t.note, amount, []) || (amount > 0 ? 'other_income' : 'other');
  }
  const BANK_NAMES = [
    [/\bchase\b/i, 'Chase'], [/\b(boa|bofa|bank of america)\b/i, 'Bank of America'], [/\b(amex|american express)\b/i, 'American Express'],
    [/wells ?fargo/i, 'Wells Fargo'], [/capital ?one/i, 'Capital One'], [/\bciti/i, 'Citi'], [/\bdiscover\b/i, 'Discover'], [/barclay/i, 'Barclays'],
    [/\bally\b/i, 'Ally'], [/\bopen ?bank\b/i, 'Open Bank'], [/\balliant\b/i, 'Alliant'], [/\bapple\b/i, 'Apple'], [/\bgemini\b/i, 'Gemini'],
    [/\brobinhood\b/i, 'Robinhood'], [/\bcoinbase\b/i, 'Coinbase'], [/\bkraken\b/i, 'Kraken'], [/\bbinance\b/i, 'Binance'], [/\buphold\b/i, 'Uphold'],
    [/crypto\.com/i, 'Crypto.com'], [/\bleumi\b/i, 'Bank Leumi'], [/\bsamsung\b/i, 'Samsung'], [/\bfidelity\b/i, 'Fidelity'], [/schwab/i, 'Charles Schwab'],
    [/vanguard/i, 'Vanguard'], [/\busaa\b/i, 'USAA'], [/navy federal/i, 'Navy Federal'], [/\bsofi\b/i, 'SoFi'], [/\bpnc\b/i, 'PNC'], [/\bu\.?s\.? bank\b/i, 'U.S. Bank'],
  ];
  const guessBank = (name) => (BANK_NAMES.find(([re]) => re.test(name)) || [])[1] || '';
  const localDay = (s) => { const d = new Date(s); return s && !isNaN(d) ? iso(d) : ''; };
  function isOldMyMoney(j) { return j && Array.isArray(j.accounts) && Array.isArray(j.transactions) && j.accounts.some((a) => a && a.kind && a.category && 'balance' in a) && !j.app; }
  /** Converts the old My Money dashboard's export. Account logos, pending transfers and expected interest are not brought over. */
  function fromOldMyMoney(j) {
    const accounts = [...j.accounts].sort((x, y) => (Number(x.order) || 0) - (Number(y.order) || 0)).map((a) => {
      let type = OLD_TYPE[oldKey(a.category)] || (a.kind === 'liability' ? 'otherDebt' : 'otherAsset');
      if (type === 'checking' && (/sav(e|ing)|money market/i.test(a.name) || Number(a.apy) > 0)) type = 'savings';
      const holdings = (a.holdings || []).map((h) => {
        const qty = Number(h.quantity ?? h.qty) || 0;
        const price = Number(h.price ?? h.priceUsd ?? h.currentPrice ?? h.manualPrice) || (qty && Number(h.value) ? Number(h.value) / qty : 0);
        return { id: uid('h'), symbol: String(h.symbol || '').toUpperCase(), name: h.name || h.symbol, qty, price, coinId: h.coinId || undefined, kind: TYPES[type].holdings || 'crypto' };
      });
      const apy = Number(a.apy) || 0;
      const acc = {
        id: uid('acc'), oldId: a.id, name: a.name, type, institution: guessBank(a.name) || (/coinstats|plaid/i.test(a.institution || '') ? '' : a.institution || ''),
        last4: (String(a.name).match(/(?:^|\D)(\d{4})(?=\D*$)/) || [])[1] || '',
        balance: round2(Math.abs(Number(a.balance) || 0)), balanceAsOf: localDay(a.updatedAt) || today(),
        notes: a.description || '', creditLimit: Number(a.creditLimit) || undefined, apy: apy ? round2(apy < 1 ? apy * 100 : apy) : undefined,
        holdings, createdAt: a.createdAt || new Date().toISOString(), updatedAt: a.updatedAt || undefined,
      };
      if (holdings.length && !holdings.some((h) => h.price)) acc.holdings.forEach((h) => { h.price = holdings.length === 1 && h.qty ? acc.balance / h.qty : 0; });
      return acc;
    });
    const byOld = new Map(accounts.map((a) => [a.oldId, a]));
    const transactions = [];
    for (const t of j.transactions) {
      const acc = byOld.get(t.accountId);
      if (!acc) continue;
      const delta = (t.direction === 'minus' ? -1 : 1) * Math.abs(Number(t.amount) || 0); // change of the stored balance
      const amount = isDebt(acc) ? -delta : delta;
      transactions.push({
        id: uid('t'), accountId: acc.id, date: localDay(t.occurredAt) || today(), amount: round2(amount),
        description: t.note || t.category || 'Activity', merchant: '', category: oldCategory(t, acc, amount), source: 'manual', applied: true,
        createdAt: t.occurredAt,
      });
    }
    accounts.forEach((a) => { delete a.oldId; });
    const left = (list) => (Array.isArray(list) ? list.filter((x) => x && x.status === 'pending').length : 0);
    return { accounts, transactions, skipped: { pendingTransfers: left(j.pendingTransfers), pendingInterest: left(j.interestAccruals), logos: j.accounts.filter((a) => a.logoDataUrl).length } };
  }

  /* ------------------------------------------------------------ prompts -- */
  const CAT_GUIDE = CATEGORIES.map((c) => `${c.id} = ${c.name}`).join('; ');
  const CAT_HINTS = 'Walmart, Target, Costco, Kroger, Publix, Aldi, Whole Foods, Trader Joe\'s, Instacart = groceries (always, even though they sell other things). Fast food, restaurants, bars, DoorDash, Uber Eats = restaurants. Starbucks, Dunkin = coffee. GameFly, Steam, PlayStation, Xbox, Nintendo = games. Netflix, Spotify, Disney+, app subscriptions = streaming. Uber/Lyft rides, parking, tolls = transport. Credit card payments, transfers between own accounts, Zelle/Venmo to self = transfer. Paychecks = salary.';
  const JSON_ONLY = 'Reply with ONLY the JSON object: no markdown fences, no comments, no text before or after.';

  function promptCategorize(items) {
    return {
      system: 'You sort bank transactions into budget categories for a personal finance app. You are fast and precise.',
      prompt: `Pick the best category for each transaction and give a clean, short merchant name.
Category ids: ${CAT_GUIDE}.
Rules: ${CAT_HINTS} Negative amount = money spent, positive = money received (a positive amount at a store is a refund: keep the store's category). Use "other" only when you really can't tell.
${JSON_ONLY}
Shape: {"items":[{"i":0,"c":"groceries","m":"Walmart"}]}
Transactions (i | amount | description):
${items.map((t, i) => `${i} | ${t.amount} | ${String(t.description).slice(0, 90)}`).join('\n')}`,
    };
  }

  function promptExtract(note, ctx) {
    return {
      system: 'You read financial documents (bank and credit card statements, screenshots of transactions, receipts, exported text) and return every transaction as strict JSON. You never guess amounts that are not shown.',
      prompt: `Today is ${ctx.today}. Read the attached document(s) and return this JSON:
{
 "docType": "statement" | "receipt" | "transactions" | "other",
 "institution": string|null,
 "accountName": string|null,
 "accountType": "checking"|"savings"|"credit"|"loan"|"mortgage"|"investment"|"crypto"|"cash"|null,
 "last4": string|null,
 "periodStart": "YYYY-MM-DD"|null,
 "periodEnd": "YYYY-MM-DD"|null,
 "endingBalance": number|null,
 "transactions": [{"date":"YYYY-MM-DD","description":"text as printed","merchant":"clean merchant name","amount":-12.34,"category":"groceries"}],
 "receipt": null | {"merchant":string,"total":number,"date":"YYYY-MM-DD"|null,"last4":string|null,"paymentMethod":string|null,"items":[{"name":string,"price":number}]}
}
Rules:
- Signs are from the account owner's side: money out (purchases, fees, interest charged, withdrawals, payments sent, checks) is NEGATIVE; money in (deposits, paychecks, refunds, credits, and payments received BY a credit card) is POSITIVE.
- endingBalance: the closing balance on the statement. For credit cards and loans, the amount owed as a positive number.
- last4: the last 4 digits of the card or account number if they are shown anywhere (e.g. "ending in 9902", "XXXX-9902").
- A receipt: docType "receipt", fill "receipt" and also give ONE transaction for the total actually paid (with tax and tip) as a negative amount; the category comes from the store.
- Dates without a year: use the statement's year (careful with December/January).
- List every transaction once. Skip running balances, totals, summaries and ads.
- category is one of: ${CAT_GUIDE}. ${CAT_HINTS}
${note ? `The user says: "${String(note).slice(0, 400)}"\n` : ''}${JSON_ONLY}`,
    };
  }

  function promptColumns(lines) {
    return {
      system: 'You identify the columns of bank export files.',
      prompt: `These are the first lines of a bank or card export. Find the columns (0-based indexes after splitting on the delimiter).
${JSON_ONLY}
Shape: {"headerRow": number (-1 if none), "date": n, "desc": n, "amount": n or -1, "debit": n or -1, "credit": n or -1, "balance": n or -1, "moneyOutIsPositive": true|false}
Lines:
${lines.slice(0, 15).join('\n')}`,
    };
  }

  function promptChat(ctx, history, message) {
    const accs = ctx.accounts.map((a) => `${a.id} | ${a.name} | ${TYPES[a.type] ? TYPES[a.type].label : a.type} | ${a.last4 || '-'} | ${a.institution || '-'} | ${isDebt(a) ? 'owes ' : ''}${balanceOf(a).toFixed(2)}`).join('\n') || '(no accounts yet)';
    const types = Object.entries(TYPES).map(([k, v]) => `${k} = ${v.label}`).join('; ');
    return {
      system: `You are ALO, the cheerful robot mascot of TNet MyNetWorth, a personal money app. You log the user's spending and income, add accounts and assets, and answer questions about their money. Keep replies short, warm and a little playful.
You always answer with ONLY a JSON object: {"reply": "1-3 short sentences", "actions": []}
Actions you can include:
1. {"type":"add_transaction","accountId":"<id>","date":"YYYY-MM-DD","amount":-5.5,"description":"Tennis ball","merchant":"","category":"sports"}  (negative = spent, positive = received)
2. {"type":"transfer","fromId":"<id>","toId":"<id>","amount":500,"date":"YYYY-MM-DD","description":"Card payment"}  (money between the user's own accounts, e.g. paying a card or loan)
3. {"type":"add_account","name":"Toyota Camry","accountType":"<type>","balance":18000,"institution":"","last4":"","creditLimit":null}  (for debts, balance = amount owed, positive)
4. {"type":"update_balance","accountId":"<id>","balance":250000,"note":"new estimate"}
5. {"type":"report","title":"Food · November 2026","from":"YYYY-MM-DD","to":"YYYY-MM-DD","kind":"expense"|"income"|"both","categories":[],"accountIds":[],"search":"","breakdown":"category"|"merchant"|"month"|"account"}
Rules:
- For any question about how much was spent or earned, use a report action. The app adds up the exact numbers from the user's data and shows them under your reply, so do NOT write totals yourself.
- Balances and net worth: answer from the accounts list below.
- Find cards and accounts by their last 4 digits, name or bank. If you can't tell which account, ask one short question and send no actions.
- Food = groceries + restaurants + coffee. "Last month" = the previous calendar month. "This year" = Jan 1 to today.
- Use "search" in a report for a merchant or word (e.g. "starbucks").
- You can't delete things; say they can delete in the app.
- Default date: today. Pick the category from the merchant.
Today: ${ctx.today} (${ctx.weekday}).
Net worth: ${ctx.netWorth} (assets ${ctx.assets}, debts ${ctx.debts}).
Accounts (id | name | type | last4 | bank | balance):
${accs}
Account types: ${types}
Category ids: ${CAT_GUIDE}`,
      prompt: `${history.length ? 'Conversation so far:\n' + history.map((h) => `${h.role === 'user' ? 'User' : 'ALO'}: ${h.text}`).join('\n') + '\n\n' : ''}User: ${message}\n\n${JSON_ONLY}`,
    };
  }

  /** Finds the JSON object in Claude's answer. */
  function parseJson(text) {
    let s = String(text || '').trim();
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fence) s = fence[1].trim();
    try { return JSON.parse(s); } catch {}
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch {} }
    throw new Error('ALO could not read the answer. Try again.');
  }

  /** Simple entries without AI: "spent $12 at Chipotle on card 9902", "got paid 3200". */
  function quickParse(text, accounts) {
    const s = String(text || '');
    const m = s.match(/\$?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(?:dollars|usd|bucks)?/i);
    if (!m) return null;
    const amount = parseFloat(m[1].replace(/,/g, ''));
    if (!amount) return null;
    const income = /\b(got paid|paycheck|received|earned|income|deposit(ed)?|salary|sold)\b/i.test(s);
    const spent = /\b(spent|bought|paid|purchase[d]?|ordered|charged|cost)\b/i.test(s);
    if (!income && !spent) return null;
    const four = (s.match(/\b(\d{4})\b(?!\s*(dollars|usd))/) || [])[1];
    let acc = four ? accounts.find((a) => a.last4 === four) : null;
    if (!acc) acc = accounts.find((a) => a.name && new RegExp(`\\b${a.name.split(/\s+/)[0].replace(/[^\w]/g, '')}\\b`, 'i').test(s) && TYPES[a.type] && TYPES[a.type].tx);
    if (!acc) return null;
    const what = (s.match(/\b(?:bought|on|for|at)\s+(?:an?\s+|some\s+)?([a-z][\w' &-]{2,40}?)(?:\s+(?:for|at|with|on|using|and)\b|[.,!]|$)/i) || [])[1] || (income ? 'Income' : 'Purchase');
    const amt = income ? amount : -amount;
    return { type: 'add_transaction', accountId: acc.id, date: today(), amount: amt, description: what.trim().replace(/^\w/, (c) => c.toUpperCase()), merchant: '', category: categorize(what, amt, []) || (income ? 'other_income' : 'other') };
  }

  /* ------------------------------------------------------- sample data -- */
  function sampleData() {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const now = today();
    const A = (o) => ({ id: uid('acc'), balanceAsOf: now, createdAt: new Date().toISOString(), holdings: [], ...o });
    const chk = A({ name: 'Everyday Checking', type: 'checking', institution: 'Chase', last4: '4521', balance: 8420.17 });
    const sav = A({ name: 'High-Yield Savings', type: 'savings', institution: 'Ally', last4: '7788', balance: 25300, apy: 4.1 });
    const card = A({ name: 'Sapphire Preferred', type: 'credit', institution: 'Chase', last4: '9902', balance: 1245.6, creditLimit: 15000 });
    const apple = A({ name: 'Apple Card', type: 'credit', institution: 'Goldman Sachs', last4: '3310', balance: 382.4, creditLimit: 6000 });
    const cash = A({ name: 'Wallet cash', type: 'cash', balance: 320 });
    const home = A({ name: 'Family home', type: 'realestate', balance: 465000, notes: 'Estimate' });
    const mort = A({ name: 'Home mortgage', type: 'mortgage', institution: 'Rocket Mortgage', balance: 281400 });
    const car = A({ name: 'Toyota RAV4', type: 'vehicle', balance: 24500 });
    const carLoan = A({ name: 'Car loan', type: 'loan', institution: 'Toyota Financial', balance: 11850 });
    const k401 = A({ name: '401(k)', type: 'retirement', institution: 'Fidelity', holdings: [{ id: uid('h'), symbol: 'VOO', name: 'Vanguard S&P 500', qty: 142, price: 612.4, kind: 'stock' }] });
    const coin = A({ name: 'Coinbase', type: 'crypto', holdings: [{ id: uid('h'), symbol: 'BTC', name: 'Bitcoin', qty: 0.42, price: 96500, kind: 'crypto' }, { id: uid('h'), symbol: 'ETH', name: 'Ethereum', qty: 3.1, price: 3480, kind: 'crypto' }] });
    const gold = A({ name: 'Gold coins', type: 'metals', holdings: [{ id: uid('h'), symbol: 'XAU', name: 'Gold (oz)', qty: 4, price: 4150, kind: 'metal' }] });
    const ring = A({ name: 'Jewelry', type: 'jewelry', balance: 6800 });
    const accounts = [chk, sav, card, apple, cash, home, mort, car, carLoan, k401, coin, gold, ring];

    const tx = [];
    const T = (acc, date, amount, description, category, source = 'csv') => tx.push({ id: uid('t'), accountId: acc.id, date, amount: round2(amount), description: source === 'manual' ? description : (cleanMerchant(description) || description), bankDescription: source === 'manual' ? undefined : description, merchant: cleanMerchant(description), category, source, applied: false, createdAt: new Date().toISOString() });
    const start = toDate(now); start.setMonth(start.getMonth() - 5); start.setDate(1);
    for (let d = new Date(start); iso(d) <= now; d.setDate(d.getDate() + 1)) {
      const ds = iso(d), dom = d.getDate(), dow = d.getDay();
      if (dom === 1 || dom === 15) T(chk, ds, 3850, 'ACME CORP PAYROLL DIRECT DEP', 'salary');
      if (dom === 2) { T(chk, ds, -2150, 'ROCKET MORTGAGE PAYMENT', 'transfer'); T(mort, ds, 2150, 'Payment received', 'transfer'); }
      if (dom === 5) { T(chk, ds, -415, 'TOYOTA FINANCIAL AUTO PAY', 'transfer'); T(carLoan, ds, 415, 'Payment received', 'transfer'); }
      if (dom === 8) T(card, ds, -15.49, 'NETFLIX.COM', 'streaming');
      if (dom === 9) T(apple, ds, -11.99, 'SPOTIFY USA', 'streaming');
      if (dom === 11) T(card, ds, -15.95, 'GAMEFLY.COM 888-247-4263', 'games');
      if (dom === 12) T(chk, ds, -138.22 - rnd() * 40, 'FPL ELECTRIC BILL PAYMENT', 'utilities');
      if (dom === 14) T(chk, ds, -89.99, 'VERIZON WIRELESS', 'phone');
      if (dom === 18) T(chk, ds, -176.5, 'GEICO AUTO INSURANCE', 'insurance');
      if (dom === 20) { const p = round2(900 + rnd() * 500); T(chk, ds, -p, 'CHASE CREDIT CRD AUTOPAY', 'transfer'); T(card, ds, p, 'AUTOMATIC PAYMENT - THANK YOU', 'transfer'); }
      if (dom === 25) T(chk, ds, 9.4, 'INTEREST PAYMENT', 'interest');
      if (dom === 28) { T(chk, ds, -500, 'ONLINE TRANSFER TO SAVINGS', 'transfer'); T(sav, ds, 500, 'ONLINE TRANSFER FROM CHECKING', 'transfer'); }
      if (dow === 6) T(card, ds, -(95 + rnd() * 70), pick(['WAL-MART #1234 MIAMI FL', 'TARGET 00012345', 'WHOLE FOODS MKT #10']), 'groceries');
      if (dow === 3) T(apple, ds, -(28 + rnd() * 30), pick(['PUBLIX #1450', 'TRADER JOE S #671']), 'groceries');
      if (rnd() < 0.32) T(card, ds, -(9 + rnd() * 55), pick(['CHIPOTLE 2291', 'SQ *JOES PIZZA', 'UBER *EATS', 'TST* CAFE BRAZIL', 'CHICK-FIL-A #1102', 'OLIVE GARDEN 0042']), 'restaurants');
      if (rnd() < 0.22) T(apple, ds, -(4.5 + rnd() * 4), 'STARBUCKS STORE 08812', 'coffee');
      if (dow === 1 && rnd() < 0.7) T(card, ds, -(38 + rnd() * 25), pick(['SHELL OIL 57444', 'CHEVRON 0091', 'WAWA 812']), 'gas');
      if (rnd() < 0.08) T(card, ds, -(15 + rnd() * 120), pick(['AMAZON.COM*2K4', 'AMZN MKTP US*9H2', 'BEST BUY 00011', 'HOME DEPOT #0231']), pick(['shopping', 'shopping', 'electronics', 'home']));
      if (rnd() < 0.04) T(card, ds, -(20 + rnd() * 60), pick(['STEAMGAMES.COM', 'PLAYSTATION NETWORK', 'AMC THEATRES 2211']), pick(['games', 'games', 'entertainment']));
      if (rnd() < 0.03) T(cash, ds, -(5 + rnd() * 25), pick(['Farmers market', 'Car wash tip', 'Ice cream']), pick(['groceries', 'auto', 'coffee']), 'manual');
    }
    // net worth history: a gentle climb to today
    const t0 = totals({ accounts });
    const snapshots = [];
    for (let i = 11; i >= 0; i--) {
      const d = toDate(now); d.setMonth(d.getMonth() - i); if (i) d.setDate(1);
      const nw = round2(t0.netWorth - i * 4100 - (i % 3) * 900 + (i === 4 ? 2500 : 0));
      snapshots.push({ date: iso(d), netWorth: nw, assets: round2(t0.assets - i * 3000), debts: round2(t0.debts + i * 1100) });
    }
    return { accounts, transactions: tx, snapshots, milestone: { best: Math.floor(t0.netWorth / 10000) * 10000 } };
  }

  return {
    uid, today, iso, toDate, addDays, daysBetween, cents, round2, MONTHS, monthKey, monthLabel,
    GROUPS, TYPES, typeOf, isDebt, effect, balanceOf, holdingsValue, totals,
    CATEGORIES, CAT, cat, kindOf, EXPENSE_GROUPS, MERCHANT_RULES, categorize, cleanMerchant,
    periodRange, summarize,
    parseCSV, parseDate, parseAmount, detectColumns, rowsToTxns, readTable, looksFlipped,
    normKey, similar, dedupe, plaidCategory, plaidType, isOldMyMoney, fromOldMyMoney,
    promptCategorize, promptExtract, promptColumns, promptChat, parseJson, quickParse, sampleData,
  };
})();
if (typeof module !== 'undefined') module.exports = Core;
