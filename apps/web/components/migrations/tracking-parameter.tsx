export function MigrationTrackingParameter({
  parameters,
}: {
  parameters: string[] | undefined;
}) {
  if (!parameters?.length) return null;
  return (
    <div className="space-y-2 rounded-lg border p-4 text-sm">
      <p>
        These FirstPromoter links use <code>{parameters.join(", ")}</code> to
        identify the affiliate. Add this attribute to the Day One Partner
        tracking script on your marketing site and app:
      </p>
      <pre className="overflow-x-auto rounded bg-muted p-3 text-xs">{`data-referral-param="${parameters[0]}"`}</pre>
      <p>
        Test an original referral link before completing the switch. This
        setting keeps other URL parameters from choosing a different affiliate.
      </p>
    </div>
  );
}
