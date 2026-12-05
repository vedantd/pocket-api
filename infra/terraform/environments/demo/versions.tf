terraform {
  required_version = "= 1.11.4"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "= 6.38.0"
    }
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project     = "clearcheck"
      Environment = "synthetic-demo"
      ManagedBy   = "terraform"
    }
  }
}
