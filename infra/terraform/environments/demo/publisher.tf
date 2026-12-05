variable "github_oidc_provider_arn" {
  description = "Existing account GitHub Actions OIDC provider ARN; null disables publishing role."
  type        = string
  default     = null

  validation {
    condition     = var.github_oidc_provider_arn == null ? true : can(regex("^arn:aws:iam::[0-9]{12}:oidc-provider/token.actions.githubusercontent.com$", var.github_oidc_provider_arn))
    error_message = "Supply an existing GitHub OIDC provider ARN."
  }
}

resource "aws_iam_role" "publisher" {
  count = var.github_oidc_provider_arn == null ? 0 : 1
  name  = "${var.name}-image-publisher"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = var.github_oidc_provider_arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = "repo:vedantd/pocket-api:environment:aws-demo-publish"
        }
      }
    }]
  })
}

resource "aws_iam_role_policy" "publisher" {
  count = var.github_oidc_provider_arn == null ? 0 : 1
  role  = aws_iam_role.publisher[0].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["ecr:GetAuthorizationToken"]
      Resource = "*"
      }, {
      Effect = "Allow"
      Action = [
        "ecr:BatchCheckLayerAvailability",
        "ecr:InitiateLayerUpload",
        "ecr:UploadLayerPart",
        "ecr:CompleteLayerUpload",
        "ecr:PutImage",
        "ecr:BatchGetImage",
        "ecr:DescribeImages",
        "ecr:DescribeImageScanFindings"
      ]
      Resource = [for repository in aws_ecr_repository.images : repository.arn]
    }]
  })
}

output "publisher_role_arn" {
  value = try(aws_iam_role.publisher[0].arn, null)
}
