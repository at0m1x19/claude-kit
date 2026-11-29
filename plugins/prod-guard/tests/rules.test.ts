import { expect, test } from "claude-code/testing";
import { classify, DEFAULT_CONFIG, needsCurrentBranch, normalizeConfig } from "../hooks/rules.mjs";

const cfg = normalizeConfig({ prodHosts: ["app.example.com"] });
const run = (command: string, extra: Record<string, unknown> = {}) =>
  classify(command, { config: cfg, envAwsProfile: null, currentBranch: "feature/x", ...extra }).action;

test("everyday commands pass", async () => {
  for (const c of [
    "ls -la",
    "pytest tests/api -k devices -x",
    "pytest tests/test_products.py",
    "npx playwright test --project=chromium",
    "git status && git diff",
    "git push origin feature/x",
    "rm -rf node_modules .pytest_cache allure-results",
    "rm -rf ./playwright-report/*",
    "aws s3 ls --profile qa-dev",
    "aws sts get-caller-identity --profile acme-prod",
    "git commit -m 'fix prod bug in login'",
    "curl -s https://app.example.com/health",
    "grep -r prod config/",
    "cat > notes.py <<EOF\nrequests.post('https://prod.example.com')\nEOF",
  ]) {
    expect(`${c} → ${run(c)}`).toBe(`${c} → allow`);
  }
});

test("git: force-push asks, to protected branch denies", async () => {
  expect(run("git push --force origin feature/x")).toBe("ask");
  expect(run("git push -f")).toBe("ask");
  expect(run("git push --force-with-lease origin main")).toBe("deny");
  expect(run("git push origin +main")).toBe("deny");
  expect(run("git push -f", { currentBranch: "master" })).toBe("deny");
  expect(run("git push --force origin HEAD:release/2.4")).toBe("deny");
  expect(run("git reset --hard HEAD~1")).toBe("ask");
  expect(run("git clean -fdx")).toBe("ask");
  expect(run("git clean -fdn")).toBe("allow");
  expect(run("git checkout -- .")).toBe("ask");
  expect(run("git restore --staged .")).toBe("allow");
});

test("rm: risky paths ask, home and root deny", async () => {
  expect(run("rm -rf src/")).toBe("ask");
  expect(run("rm -rf .")).toBe("ask");
  expect(run("rm -rf ~")).toBe("deny");
  expect(run("sudo rm -rf /")).toBe("deny");
  expect(run("rm -rf $HOME/")).toBe("deny");
  expect(run("rm file.txt")).toBe("allow");
  expect(run("rm -rf /tmp/run-123")).toBe("allow");
  expect(run("rm -rf .claude/worktrees/flaky-login")).toBe("allow");
});

test("aws: prod profile by flag, inline env, or session env", async () => {
  expect(run("aws s3 cp report.html s3://bucket/ --profile acme-prod")).toBe("ask");
  expect(run("aws ec2 terminate-instances --instance-ids i-1 --profile acme-prod")).toBe("deny");
  expect(run("AWS_PROFILE=prod aws s3 rm s3://bucket/key")).toBe("deny");
  expect(run("aws s3 sync ./out s3://b --delete", { envAwsProfile: "company_production_admin" })).toBe("deny");
  expect(run("aws dynamodb put-item --table-name t --item '{}'", { envAwsProfile: "prd-ro" })).toBe("ask");
  expect(run("aws logs tail /aws/lambda/x --follow", { envAwsProfile: "prod" })).toBe("allow");
  expect(run("aws ec2 terminate-instances --instance-ids i-1 --profile staging")).toBe("allow");
  expect(run("aws --region eu-west-1 --profile=prod lambda invoke --function-name f out.json")).toBe("ask");
});

test("runs against prod ask, reads from prod pass", async () => {
  expect(run("ENV=prod pytest tests/smoke")).toBe("ask");
  expect(run("pytest --env=production tests/e2e")).toBe("ask");
  expect(run("BASE_URL=https://app.example.com npx playwright test")).toBe("ask");
  expect(run("curl -X DELETE https://app.example.com/api/v1/devices/42")).toBe("ask");
  expect(run("curl -d '{\"a\":1}' https://prod.example.com/api")).toBe("ask");
  expect(run("curl https://prod.example.com/api/status")).toBe("allow");
  expect(run("terraform destroy -auto-approve")).toBe("ask");
  expect(run("kubectl --context prod-eu delete pod api-1")).toBe("ask");
  expect(run("kubectl --context dev delete pod api-1")).toBe("allow");
});

test("the worst segment wins", async () => {
  expect(run("pytest -x && git push -f origin main")).toBe("deny");
  expect(run("ls; ENV=prod pytest")).toBe("ask");
});

test("config: custom lists replace defaults, junk is ignored", async () => {
  const custom = normalizeConfig({ prodAwsProfiles: ["live"], prodMarkers: ["(", "\\blive\\b"], protectedBranches: "main" });
  expect(custom.prodAwsProfiles).toEqual(["live"]);
  expect(custom.protectedBranches).toEqual(DEFAULT_CONFIG.protectedBranches);
  expect(classify("aws s3 rm s3://b/k --profile acme-live", { config: custom }).action).toBe("deny");
  expect(classify("aws s3 rm s3://b/k --profile acme-prod", { config: custom }).action).toBe("allow");
  expect(classify("pytest --env live", { config: custom }).action).toBe("ask");
});

test("needsCurrentBranch for any push", async () => {
  expect(needsCurrentBranch("git push -f")).toBe(true);
  expect(needsCurrentBranch("git push --force-with-lease")).toBe(true);
  expect(needsCurrentBranch("git push origin feature")).toBe(true);
  expect(needsCurrentBranch("git status")).toBe(false);
  expect(needsCurrentBranch("pytest -f")).toBe(false);
});

test("aws profile from export, a bare assignment, or AWS_DEFAULT_PROFILE", async () => {
  expect(run("export AWS_PROFILE=prod && aws s3 rm s3://b/k")).toBe("deny");
  expect(run("AWS_PROFILE=prod; aws ec2 terminate-instances --instance-ids i-1")).toBe("deny");
  expect(run("AWS_DEFAULT_PROFILE=prod aws s3 rm s3://b/k")).toBe("deny");
  expect(run('export AWS_PROFILE="acme-prod" && aws s3 cp a s3://b/')).toBe("ask");
  expect(run("export AWS_PROFILE=prod; unset AWS_PROFILE; aws s3 rm s3://b/k")).toBe("allow");
});

test("git: deleting branches and discarding work", async () => {
  expect(run("git push --delete origin main")).toBe("deny");
  expect(run("git push origin :main")).toBe("deny");
  expect(run("git push origin :feature/old")).toBe("ask");
  expect(run("git push --mirror origin")).toBe("deny");
  expect(run("git push --m origin")).toBe("deny");
  expect(run("git push --b -f origin")).toBe("deny");
  expect(run("git push -o ci.skip -f origin main")).toBe("deny");
  expect(run("git push -u origin feature/x")).toBe("allow");
  expect(run("git branch -D main")).toBe("ask");
  expect(run("git branch -d merged")).toBe("allow");
  expect(run("git checkout -f main")).toBe("ask");
  expect(run("git checkout -- src/")).toBe("ask");
  expect(run("git checkout -b feature/y")).toBe("allow");
  expect(run("git restore src/")).toBe("ask");
  expect(run("git stash drop")).toBe("ask");
  expect(run("git stash")).toBe("allow");
  expect(run("git clean --f")).toBe("ask");
  expect(run("git reset --h")).toBe("ask");
  expect(run("git checkout --f main")).toBe("ask");
});

test("git branch: force delete asks in every spelling, safe forms pass", async () => {
  for (const c of [
    "git branch -D feature/old",
    "git branch --delete --force feature/old",
    "git branch --force --delete feature/old",
    "git branch -d -f feature/old",
    "git branch -d --force feature/old",
    "git branch --delete -f feature/old",
    "git branch -Df feature/old",
    "git branch -fD feature/old",
    "git branch --del --forc feature/old",
    "git branch --d --force feature/old",
    "git branch --d -f feature/old",
    "git -C path branch -D x",
    "git --no-pager -c core.pager=cat branch -D x",
  ]) {
    expect(`${c} → ${run(c)}`).toBe(`${c} → ask`);
  }
  for (const c of ["git branch -d feature/old", "git branch", "git branch -a", "git branch -m old new", "git branch --list"]) {
    expect(`${c} → ${run(c)}`).toBe(`${c} → allow`);
  }
});

test("rm: absolute paths outside the session folder are not safe", async () => {
  const at = { cwd: "/work/repo" };
  expect(run("rm -rf /Users/me/Documents/reports", at)).toBe("ask");
  expect(run("rm -rf /build", at)).toBe("ask");
  expect(run("rm -rf /work/repo/node_modules", at)).toBe("allow");
  expect(run("rm -rf src/build", at)).toBe("ask");
  expect(run("rm -rf build", at)).toBe("allow");
  expect(run("rm -rf src/node_modules", at)).toBe("allow");
  for (const c of ["rm -rf ${HOME}/", "rm -rf /.", "rm -rf //", "rm -rf ~/.", "sleep 1 & rm -rf ~"]) {
    expect(`${c} → ${run(c)}`).toBe(`${c} → deny`);
  }
  expect(run("rm -f file.txt")).toBe("allow");
  expect(run("rm -r dir")).toBe("ask");
});

test("prod markers only where an environment is picked", async () => {
  for (const c of [
    "NODE_ENV=production npm run build",
    "npm run build:prod",
    "docker build -f Dockerfile.prod .",
    "pip install -r requirements-prod.txt",
    "vim config/prod.yaml",
    "npm test -- --grep 'prod'",
    "git commit -m 'fix; rm -rf ~'",
    "cmd 2>&1 | tee log",
  ]) {
    expect(`${c} → ${run(c)}`).toBe(`${c} → allow`);
  }
  expect(run("./deploy.sh prod")).toBe("ask");
  expect(run("make deploy ENV=prod")).toBe("ask");
  expect(run("RAILS_ENV=production rails db:migrate")).toBe("ask");
  expect(run("pytest --env production")).toBe("ask");
});

test("wrappers, nested shells and substitutions are seen through", async () => {
  for (const c of ["timeout 60 git push -f origin main", "nice git push --force origin main", "sudo -u deploy git push -f origin main",
    "bash -c 'git push -f origin main'", "echo $(rm -rf ~)", "(cd x && git push -f origin main)"]) {
    expect(`${c} → ${run(c)}`).toBe(`${c} → deny`);
  }
});

test("an explicit AWS profile wins over the session one", async () => {
  expect(run("aws s3 rm s3://b/k --profile staging", { envAwsProfile: "prod" })).toBe("allow");
  expect(run("aws s3 rm s3://b/k", { envAwsProfile: "prod" })).toBe("deny");
});

test("ref rewrites, prod databases and the current kube context ask", async () => {
  for (const [c, extra] of [["git branch -f main HEAD~3", {}], ["git update-ref -d refs/heads/main", {}], ["git switch -f main", {}],
    ["psql -h prod-db.internal -c 'drop table x'", {}], ["kubectl delete pod x", { kubeContext: "eks-prod-eu" }]]) {
    expect(`${c} → ${run(c, extra)}`).toBe(`${c} → ask`);
  }
  expect(run("kubectl delete pod x", { kubeContext: "dev" })).toBe("allow");
  expect(run("pip install git+https://github.com/x/prod-tools")).toBe("allow");
});

test("fable review: heredocs, pipes into a shell, prod names and flags", async () => {
  const at = { cwd: "/work/repo" };
  for (const [c, want, extra] of [
    ["bash <<EOF\nrm -rf ~\nEOF", "deny", {}],
    ["bash -s <<'EOF'\ngit push --force origin main\nEOF", "deny", {}],
    ["echo 'rm -rf ~' | sh", "deny", {}],
    ["cat <<EOF | kubectl --context prod apply -f -\nx\nEOF", "ask", {}],
    ["psql -d app_prod -c 'delete from t'", "ask", {}],
    ["npm run deploy:prod", "ask", {}],
    ["make deploy-prod", "ask", {}],
    ["vercel --prod", "ask", {}],
    ["./deploy.sh -e prod", "ask", {}],
    ["export ENV=prod && ./deploy.sh", "ask", {}],
    ["curl -X POST prod.example.com/x", "ask", {}],
    ["ssh deploy@prod.example.com 'systemctl restart app'", "ask", {}],
    ["ssh deploy@prod.example.com uptime", "allow", {}],
    ["git checkout feature/foo", "allow", {}],
    ["gcloud logging read --project my-prod", "allow", {}],
    ["echo \"use <<EOF\"\ngit push -f origin main", "deny", {}],
    ["bash -c -- 'git push -f origin main'", "deny", {}],
    ["time (git push -f origin main)", "deny", {}],
    ["kubectl config use-context prod && kubectl delete pod x", "ask", {}],
    ["kubectl exec -it api -- rm -rf /data", "ask", { kubeContext: "eks-prod" }],
    ["pulumi destroy", "ask", {}],
    ["terragrunt run-all destroy", "ask", {}],
    ["git checkout src/file.ts", "ask", {}],
    ["git push --force --all", "deny", {}],
    ["git push --mir", "deny", {}],
    ["git push -4f origin main", "deny", {}],
    ["git reset --har", "ask", {}],
    ["git push -f origin @", "deny", { currentBranch: "main" }],
    ["pip install prod", "allow", {}],
    ["black prod", "allow", {}],
    ["conda activate prod", "allow", {}],
    ["eslint --env production .", "allow", {}],
    ["cargo build --profile production", "allow", {}],
    ["docker run -e NODE_ENV=production app", "allow", {}],
    ["kubectl rollout status deploy/api", "allow", { kubeContext: "prod" }],
    ["helm upgrade api ./chart --dry-run", "allow", { kubeContext: "prod" }],
    ['rm -rf "$TMPDIR/x"', "allow", at],
    ["rm -rf .next target", "allow", at],
    ["cd /etc && rm -rf build", "ask", at],
    ["rm -rf ''", "allow", at],
  ]) {
    expect(`${c} → ${run(c, extra)}`).toBe(`${c} → ${want}`);
  }
});

test("fifth review: find -exec rm with negation, -o, -prune or a home/root start asks", async () => {
  for (const c of ["find ~ ! -name node_modules -exec rm -rf {} +", "find / -name build -o -type d -exec rm -rf {} +",
    "find ~ -name node_modules -prune -o -exec rm -rf {} +", "find ~ -name build -exec rm -rf {} +", "find . -name build -exec rm -rf {} +"]) {
    expect(`${c} → ${run(c, { cwd: "/work/repo" })}`).toBe(`${c} → ask`);
  }
  expect(run("find . -name __pycache__ -exec rm -rf {} +", { cwd: "/work/repo" })).toBe("allow");
});

test("sixth review: comments, $() inside words, path-qualified wrappers", async () => {
  for (const c of ["# don't use --force unless needed\ngit push --force origin main", "LAST=$(git log -1 --format=%H) git push --force origin main",
    "D=$(date -u '+%Y %m') rm -rf ~", "/usr/bin/sudo rm -rf ~", "/usr/bin/env bash -c 'rm -rf ~'"]) {
    expect(`${c} → ${run(c, { cwd: "/work/repo" })}`).toBe(`${c} → deny`);
  }
  for (const c of ["git checkout main 2>&1 | tail -3", "pytest tests/deploy/test_prod.py", "npm audit --production"]) {
    expect(`${c} → ${run(c, { cwd: "/work/repo" })}`).toBe(`${c} → allow`);
  }
});

test("seventh review: deploy scripts by path, workspace scripts, psql writes, temp-safe find -delete", async () => {
  for (const c of ["python deploy.py prod", "bash scripts/deploy.sh prod", "ansible-playbook playbooks/prod.yml", "docker push registry.io/app:prod",
    "yarn workspace api run deploy:prod", "psql -h prod-db -c '\\copy users from users.csv'", "find . -type f -delete"]) {
    expect(`${c} → ${run(c, { cwd: "/work/repo" })}`).toBe(`${c} → ask`);
  }
  for (const c of ["find dist -delete", "yamllint deploy/prod/values.yaml"]) expect(`${c} → ${run(c, { cwd: "/work/repo" })}`).toBe(`${c} → allow`);
});
