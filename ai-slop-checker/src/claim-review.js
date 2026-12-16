"use strict";
// Shared offline example. A change report contains rule IDs and counts only.
(function(root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory(require("./scanner.js"),require("./rules-loader.js"));
  } else {
    root.ClaimReview = factory(root.SlopScanner,root.SlopRules);
  }
})(globalThis, function(scanner,loader) {
  const policy = Object.freeze([
    {id:"scan-limits", phrase:"unlimited scans", action:"Replace the claim with the URL cap and reset time."},
    {id:"conformance", phrase:"fully compliant", action:"State which checks ran and what needs human review."},
    {id:"sales", phrase:"start your free trial", action:"Verify checkout status and offer the actual onboarding path."},
    {id:"availability", phrase:"always online", action:"Show the observed interval for the named service."},
  ].map(Object.freeze));

  function validate(rules) {
    const ids = new Set();
    if (!Array.isArray(rules) || !rules.length || rules.length>64) throw new Error("Use 1 to 64 phrase rules.");
    return rules.map(rule => {
      if (!rule || typeof rule !== "object" || Object.keys(rule).sort().join()!=="action,id,phrase" ||
          typeof rule.id!=="string" || !/^[a-z][a-z0-9-]{0,49}$/.test(rule.id) || ids.has(rule.id) ||
          typeof rule.phrase!=="string" || !/^[a-z0-9][a-z0-9 '-]{0,98}[a-z0-9]$/i.test(rule.phrase) ||
          typeof rule.action!=="string" || !rule.action.trim() || rule.action.length>240) {
        throw new Error("Invalid or duplicate claim rule. Check the policy format.");
      }
      ids.add(rule.id);
      return {id:"claim-"+rule.id,category:"claim-review",kind:"phrase",match:rule.phrase,
        desc:"Check this phrase against the approved offer.",severity:3,fix:rule.action};
    });
  }

  function review(before,after,rules=policy) {
    if (![before,after].every(text=>typeof text==="string" && text.length<=50000)) {
      throw new Error("Use two text drafts of at most 50,000 characters each.");
    }
    const patterns = validate(rules);
    const custom = loader.loadRules({
      categories: [{id:"claim-review",name:"Claims to review",desc:"Check against the approved product scope."}],
      patterns,
    });
    const engine = scanner.createEngine(custom);
    function counts(text) {
      const totals = new Map();
      for (const match of engine.scanText(text, {suppress:false}).matches) {
        if (match.category==="claim-review") totals.set(match.id,(totals.get(match.id)||0)+1);
      }
      return totals;
    }
    const left = counts(before), right = counts(after);
    const rows = patterns.map(({id})=>{
      const a=left.get(id)||0, b=right.get(id)||0;
      return {id:id.slice(6),before:a,after:b,increase:Math.max(0,b-a)};
    });
    return {
      review:"literal phrase counts only",
      increases:rows.reduce((n,r)=>n+r.increase,0),
      remaining:rows.reduce((n,r)=>n+r.after,0),
      human_review_required:true,
      rows,
    };
  }
  return {policy,review};
});
