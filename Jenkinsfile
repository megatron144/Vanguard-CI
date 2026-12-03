@Library('jenkins-shared-library@main') _

pipeline {
  agent any

  options {
    timestamps()
    disableConcurrentBuilds()
    timeout(time: 45, unit: 'MINUTES')
  }

  environment {
    VANGUARD_API_URL = 'http://localhost:4000'
    GITOPS_REPO_URL  = 'https://github.com/megatron144/Vanguard-CI-GitOps.git'
    IMAGE_TAG        = "${env.GIT_COMMIT ? env.GIT_COMMIT.take(8) : 'local'}-${env.BUILD_NUMBER}"
  }

  stages {
    stage('Checkout') {
      steps {
        checkout scm
      }
    }

    stage('Install & Test') {
      parallel {
        stage('API') {
          steps {
            dir('api') {
              sh 'npm ci && npm test'
            }
          }
        }
        stage('Worker') {
          steps {
            dir('worker') {
              sh 'npm ci && npm test'
            }
          }
        }
        stage('Client') {
          steps {
            dir('client') {
              sh 'npm ci && npm run build'
            }
          }
        }
      }
    }

    stage('SonarQube') {
      steps {
        sonarCheck(projectKey: 'vanguard-ci', sonarServer: 'sonarqube', qualityGate: true)
      }
    }

    stage('OWASP Dependency-Check') {
      steps {
        owaspScan(scanPath: '.', failCvss: 7, nvdCredentialsId: 'nvd-api-key')
      }
    }

    stage('Vanguard Security Gate (Dogfood)') {
      steps {
        vanguardAudit(
          apiUrl: "${env.VANGUARD_API_URL}",
          apiKeyCredentialsId: 'vanguard-api-key',
          failOn: 'HIGH',
          onServiceError: 'warn'
        )
      }
    }

    stage('Docker Build') {
      steps {
        parallel(
          'api': {
            dockerBuildPush(image: 'debarr/vanguard-api', tag: "${env.IMAGE_TAG}", dockerfile: 'api/Dockerfile', context: '.', push: false)
          },
          'worker': {
            dockerBuildPush(image: 'debarr/vanguard-worker', tag: "${env.IMAGE_TAG}", dockerfile: 'worker/Dockerfile', context: '.', push: false)
          },
          'client': {
            dockerBuildPush(image: 'debarr/vanguard-client', tag: "${env.IMAGE_TAG}", dockerfile: 'client/Dockerfile', context: '.', push: false)
          },
          'sandbox': {
            dockerBuildPush(image: 'debarr/vanguard-sandbox', tag: "${env.IMAGE_TAG}", dockerfile: 'sandbox/Dockerfile', context: 'sandbox', push: false)
          }
        )
      }
    }

    stage('Trivy Scan') {
      steps {
        trivyScan(image: "debarr/vanguard-api:${env.IMAGE_TAG}", severity: 'CRITICAL,HIGH', exitCode: 1)
        trivyScan(image: "debarr/vanguard-worker:${env.IMAGE_TAG}", severity: 'CRITICAL,HIGH', exitCode: 1)
        trivyScan(image: "debarr/vanguard-client:${env.IMAGE_TAG}", severity: 'CRITICAL,HIGH', exitCode: 1)
        trivyScan(image: "debarr/vanguard-sandbox:${env.IMAGE_TAG}", severity: 'CRITICAL,HIGH', exitCode: 1)
      }
    }

    stage('Push Images') {
      when {
        branch 'main'
      }
      steps {
        dockerBuildPush(image: 'debarr/vanguard-api', tag: "${env.IMAGE_TAG}", dockerfile: 'api/Dockerfile', context: '.', credentialsId: 'dockerhub-creds', push: true)
        dockerBuildPush(image: 'debarr/vanguard-worker', tag: "${env.IMAGE_TAG}", dockerfile: 'worker/Dockerfile', context: '.', credentialsId: 'dockerhub-creds', push: true)
        dockerBuildPush(image: 'debarr/vanguard-client', tag: "${env.IMAGE_TAG}", dockerfile: 'client/Dockerfile', context: '.', credentialsId: 'dockerhub-creds', push: true)
        dockerBuildPush(image: 'debarr/vanguard-sandbox', tag: "${env.IMAGE_TAG}", dockerfile: 'sandbox/Dockerfile', context: 'sandbox', credentialsId: 'dockerhub-creds', push: true)
      }
    }

    stage('Update GitOps Repo') {
      when {
        branch 'main'
      }
      steps {
        updateGitOpsRepo(
          repoUrl: "${env.GITOPS_REPO_URL}",
          credentialsId: 'github-pat',
          branch: 'main',
          imageMap: [
            'debarr/vanguard-api': "${env.IMAGE_TAG}",
            'debarr/vanguard-worker': "${env.IMAGE_TAG}",
            'debarr/vanguard-client': "${env.IMAGE_TAG}",
            'debarr/vanguard-sandbox': "${env.IMAGE_TAG}"
          ]
        )
      }
    }
  }

  post {
    success {
      script {
        withCredentials([string(credentialsId: 'slack-webhook', variable: 'SLACK_WEBHOOK')]) {
          sh '''
            if [ -n "${SLACK_WEBHOOK:-}" ]; then
              curl -sS -X POST -H 'Content-type: application/json' \
                --data "{\"text\":\"Vanguard-CI pipeline SUCCEEDED (#${BUILD_NUMBER}, tag ${IMAGE_TAG})\"}" \
                "${SLACK_WEBHOOK}" || true
            fi
          '''
        }
      }
    }
    failure {
      script {
        withCredentials([string(credentialsId: 'slack-webhook', variable: 'SLACK_WEBHOOK')]) {
          sh '''
            if [ -n "${SLACK_WEBHOOK:-}" ]; then
              curl -sS -X POST -H 'Content-type: application/json' \
                --data "{\"text\":\"Vanguard-CI pipeline FAILED (#${BUILD_NUMBER}, branch ${BRANCH_NAME})\"}" \
                "${SLACK_WEBHOOK}" || true
            fi
          '''
        }
      }
    }
    always {
      archiveArtifacts artifacts: 'trivy-reports/*,owasp-reports/*', allowEmptyArchive: true
      cleanWs()
    }
  }
}
