#!/bin/bash
# Permite que GitHub Actions de cesar385/diegopohl publique en Firebase Hosting (y nada más).
# No crea ni guarda claves. Se ejecuta una sola vez en Cloud Shell. Se puede repetir sin problemas.
set -u
P=pohl-taller; N=550174298301; R=cesar385/diegopohl; SA=github-hosting@$P.iam.gserviceaccount.com
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com firebasehosting.googleapis.com --project $P
gcloud iam service-accounts describe $SA --project $P >/dev/null 2>&1 || { gcloud iam service-accounts create github-hosting --display-name="GitHub Hosting" --project $P; sleep 15; }
gcloud projects add-iam-policy-binding $P --member=serviceAccount:$SA --role=roles/firebasehosting.admin --condition=None --format='value(etag)' && echo "OK permiso solo Hosting"
gcloud iam workload-identity-pools describe github --location=global --project $P >/dev/null 2>&1 || gcloud iam workload-identity-pools create github --location=global --display-name=GitHub --project $P
gcloud iam workload-identity-pools providers describe github --workload-identity-pool=github --location=global --project $P >/dev/null 2>&1 || \
gcloud iam workload-identity-pools providers create-oidc github --workload-identity-pool=github --location=global --project $P \
  --issuer-uri=https://token.actions.githubusercontent.com \
  --attribute-mapping='google.subject=assertion.sub,attribute.repository=assertion.repository' \
  --attribute-condition="assertion.repository=='$R' && assertion.ref in ['refs/heads/main','refs/heads/firebase']"
gcloud iam service-accounts add-iam-policy-binding $SA --project $P --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$N/locations/global/workloadIdentityPools/github/attribute.repository/$R" --format='value(etag)' && echo "OK vinculado a $R"
echo FIN
