# Terraform

`terraform-quasarlab` creates the Proxmox VMs. What runs inside a VM is Ansible's job, and anything inside the K8s cluster is ArgoCD's.

## Day-to-day

```bash
terraform init                              # one-time per workspace, plus after backend changes
terraform validate                          # syntax + provider schema check
terraform fmt -recursive                    # canonical formatting
terraform plan -out plan.tfplan             # always plan into a file, review, then apply that file
terraform apply plan.tfplan                 # exactly what was planned, no surprises
```

`plan -out` then `apply <file>` is the only safe pattern when something else might be changing the same resources between planning and applying. Delete the plan file afterwards, because it contains variable values.

Stacks that need Proxmox credentials run through a wrapper. It fills the variables from the local secret cache, and it lets only one run per stack go at a time:

```bash
cd proxmox/<stack>
../../scripts/tf-cached-secrets.sh plan
```

## State management

```bash
terraform state list
terraform state show <addr>
terraform state mv <from> <to>              # refactor without rebuild
terraform state rm <addr>                   # forget without destroying (use carefully)
```

State uses the `local` backend, with one state file per stack on a NAS share. It is never in Git.

## Drift and import

```bash
# What does the cloud actually look like vs what state says?
terraform plan -refresh-only

# Bring an existing resource under management:
terraform import <addr> <provider-id>
```

Nothing runs this on a schedule, so check for drift by hand before a change.

## Workspaces

```bash
terraform workspace list
terraform workspace new   <name>
terraform workspace select <name>
```

The lab has only one environment, so workspaces are unused. Each stack has its own directory and its own state instead.

## Providers I use

| Provider | What for |
|----------|----------|
| `Telmate/proxmox` | VM provisioning, cloud-init |

## Module structure

```text
terraform-quasarlab/
  modules/
    proxmox/vm/        # the reusable VM module
  proxmox/
    kubernetes/        # one directory per stack, each with its own state
    nginx/
    jellyfin/
    ...
  scripts/             # the credentials wrapper and a plan checker
```

Reusable modules live in `modules/`. I do not pull in Terraform Registry modules unless I have read them; opaque modules are a supply-chain risk.

## Things I reach for when something is wrong

| Question | Command |
|----------|---------|
| Did my last apply do what I thought? | `terraform show <plan-file>` or `terraform state show <addr>` |
| Is my state out of sync with reality? | `terraform plan -refresh-only` |
| Why is plan so slow? | `TF_LOG=DEBUG terraform plan 2> tf.log` and check provider call counts |
| Did someone mutate a resource by hand? | `terraform plan -refresh-only`, see the diff |
