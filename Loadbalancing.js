const cdk = require("aws-cdk-lib");
const ecs = require("aws-cdk-lib/aws-ecs");
const ec2 = require("aws-cdk-lib/aws-ec2");
const ecs_patterns = require("aws-cdk-lib/aws-ecs-patterns");
const s3 = require("aws-cdk-lib/aws-s3");
const s3deploy = require("aws-cdk-lib/aws-s3-deployment");
const rds = require("aws-cdk-lib/aws-rds");

class AppStack extends cdk.Stack {
  constructor(scope, id, props) {
    super(scope, id, props);

    // --- Networking ---
    const vpc = new ec2.Vpc(this, "AppVPC", { maxAzs: 2 });

    // --- Database ---
    const db = new rds.DatabaseInstance(this, "AppDB", {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_15 }),
      vpc,
      multiAz: false,
      allocatedStorage: 20,
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T3, ec2.InstanceSize.MICRO),
      credentials: rds.Credentials.fromGeneratedSecret("postgres"),
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      deletionProtection: false,
      publiclyAccessible: false
    });

    // --- Backend Service (ECS + ALB) ---
    const cluster = new ecs.Cluster(this, "AppCluster", { vpc });

    const fargateService = new ecs_patterns.ApplicationLoadBalancedFargateService(this, "AppService", {
      cluster,
      desiredCount: 2,
      cpu: 256,
      memoryLimitMiB: 512,
      publicLoadBalancer: true,
      taskImageOptions: {
        image: ecs.ContainerImage.fromRegistry("node:18-alpine"),
        containerPort: 3000,
        environment: {
          NODE_ENV: "production",
          DB_HOST: db.instanceEndpoint.hostname,
          DB_USER: "postgres",
        },
        command: ["sh", "-c", "npx serve -s . || sleep 3600"]
      }
    });

    db.connections.allowDefaultPortFrom(fargateService.service);

    // --- Frontend Hosting (S3) ---
    const siteBucket = new s3.Bucket(this, "FrontendBucket", {
      websiteIndexDocument: "index.html",
      publicReadAccess: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true
    });

    // Deploy built frontend files (assuming ../frontend/build exists)
    new s3deploy.BucketDeployment(this, "DeployFrontend", {
      sources: [s3deploy.Source.asset("../frontend/build")],
      destinationBucket: siteBucket
    });

    // --- Outputs ---
    new cdk.CfnOutput(this, "FrontendURL", { value: siteBucket.bucketWebsiteUrl });
    new cdk.CfnOutput(this, "BackendURL", { value: fargateService.loadBalancer.loadBalancerDnsName });
    new cdk.CfnOutput(this, "DatabaseEndpoint", { value: db.instanceEndpoint.hostname });
  }
}

module.exports = { AppStack };
