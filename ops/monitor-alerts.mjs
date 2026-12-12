const minute = 60_000;
const day = 24 * 60 * minute;
const karachi = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function schedule(now) {
  const [hour, minutes] = karachi.format(now).split(':').map(Number);
  const elapsed = (hour * 60 + minutes - (3 * 60 + 15) + 1440) % 1440;
  const latest = Math.floor(now / minute) * minute - elapsed * minute;
  const due = elapsed < 60 ? latest - day : latest;

  return { due, nextDeadline: due + day + 60 * minute };
}

function sum(counts) {
  return Object.values(counts).reduce((total, n) => total + n, 0);
}

export function evaluate(data, now, baseline) {
  const incidents = [];
  const unavailable = [];
  const { due, nextDeadline } = schedule(now);
  const deployment = data.deployment;
  const age = deployment && now - deployment.createdAt;
  const startup = deployment && age < 5 * minute;
  const firstRun = deployment && deployment.createdAt + 5 * minute > due;

  if (!deployment) {
    unavailable.push('deployment');
  } else if (['FAILED', 'CRASHED', 'REMOVED'].includes(deployment.status)) {
    incidents.push('deployment_failed');
  } else if (deployment.status !== 'SUCCESS') {
    unavailable.push('deployment_in_progress');
  }

  const http = data.http && {
    total: sum(data.http),
    failed: Object.entries(data.http).reduce((n, [status, count]) => n + (Number(status) >= 500 ? count : 0), 0),
  };

  if (!http?.total) {
    unavailable.push('http');
  } else if (http.failed >= 3 && http.failed * 100 >= http.total * 2) {
    incidents.push('http_5xx');
  }

  const postings = data.postings && { ...data.postings, activity: sum(data.postings) ? 'observed' : 'no_activity' };

  if (!postings) {
    unavailable.push('postings');
  } else if (postings.failed >= 2) {
    incidents.push('posting_failed');
  }

  if (!data.workers) {
    unavailable.push('workers');
  } else {
    for (const failure of ['worker.bootstrap_warning', 'worker.job_failed', 'worker.queue_error']) {
      if (data.workers[failure]) {
        incidents.push(failure);
      }
    }
  }

  let result = 'unknown';
  let credits = null;
  const daily = data.daily;

  if (data.ambiguous) {
    unavailable.push('latest_reconciliation');
  }

  if (!daily) {
    unavailable.push('reconciliation');
  } else if (daily['reconciliation.failed']) {
    result = 'failed';
    incidents.push('reconciliation_failed');
  } else if (data.ambiguous) {
    result = 'unknown';
  } else if (daily['reconciliation.unresolved'] || daily['reconciliation.completed']) {
    credits = daily['reconciliation.unresolved'] ? data.credits : 0;

    if (credits === null || (daily['reconciliation.unresolved'] && !credits)) {
      unavailable.push('unresolved_credits');
    } else if (credits !== baseline) {
      result = 'changed';
      incidents.push('credit_count_changed');
    } else {
      result = credits ? 'baseline' : 'completed';
    }
  } else if (firstRun && data.older && !sum(data.older)) {
    result = 'pending';
  } else if (firstRun && data.older?.['reconciliation.failed']) {
    result = 'failed';
    incidents.push('reconciliation_failed');
  } else if (firstRun) {
    unavailable.push('previous_schedule');
  } else if (deployment) {
    result = data.older && sum(data.older) ? 'stale' : 'missing';
    incidents.push('reconciliation_' + result);
  } else {
    unavailable.push('reconciliation_deadline');
  }

  let worker = 'unknown';

  if (data.ready === null || !deployment) {
    unavailable.push('worker_registration');
  } else if (data.ready > 0) {
    worker = 'registered';
  } else if (startup) {
    worker = 'starting';
  } else if (age <= 48 * 60 * minute) {
    worker = 'missing';
    incidents.push('worker_registration_missing');
  } else if (daily && sum(daily)) {
    worker = 'daily_activity';
  } else {
    unavailable.push('worker_registration');
  }

  let status = 'clear';

  if (incidents.length) {
    status = 'incident';
  } else if (unavailable.length) {
    status = 'unknown';
  } else if (result === 'pending' || worker === 'starting') {
    status = 'pending';
  } else if (result === 'baseline') {
    status = 'baseline';
  }

  return {
    status, incidents, unavailable, checkedAt: new Date(now).toISOString(), windowMinutes: 15,
    http, postings, worker, workerEvents: data.workers,
    reconciliation: {
      result, credits, baseline, due: new Date(due).toISOString(), nextDeadline: new Date(nextDeadline).toISOString(),
    },
  };
}

export function exitCode(report) {
  if (report.status === 'incident') {
    return 1;
  }

  return report.status === 'unknown' ? 2 : 0;
}
