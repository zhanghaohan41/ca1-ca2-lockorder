pipeline {
  agent any

  options {
    timestamps()
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '30'))
  }

  environment {
    CI = 'true'
    AUTH_SECRET = 'jenkins-local-secret'
  }

  stages {
    stage('Checkout') {
      steps {
        checkout scm
        script {
          env.GIT_COMMIT_SHORT = sh(returnStdout: true, script: 'git rev-parse --short=8 HEAD').trim()
          echo "building ${env.GIT_BRANCH} @ ${env.GIT_COMMIT_SHORT}"
        }
      }
    }

    stage('Build') {
      steps {
        sh 'npm ci --no-audit --no-fund'
        sh 'BUILD_NUMBER=${BUILD_NUMBER} npm run build'
        sh 'npm run verify:build'
        sh 'npm run contracts:validate'
      }
    }

    // develop stops here: the three stages below are NOT_EXECUTED (grey).
    stage('Test') {
      when { branch 'main' }
      steps {
        sh 'mkdir -p build/reports build/coverage'
        sh 'npm run coverage'
        sh 'npm run test:ci'
      }
    }

    stage('Archive') {
      when { branch 'main' }
      steps {
        sh 'npm run collect:reports'
        archiveArtifacts artifacts: 'build/reports/**', fingerprint: true
      }
    }

    stage('Deploy') {
      when { branch 'main' }
      steps {
        sh 'bash scripts/deploy.sh --all'
      }
    }
  }

  post {
    always {
      junit allowEmptyResults: true, testResults: 'build/reports/junit.xml'
    }
    failure {
      echo 'RED BUILD: Test failed, so Archive and Deploy were skipped; Build Artifacts stays empty.'
    }
  }
}
