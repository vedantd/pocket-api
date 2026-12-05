variable "region" {
  type    = string
  default = "us-east-1"
}

variable "name" {
  type    = string
  default = "clearcheck-demo"

  validation {
    condition     = can(regex("^clearcheck-demo(-[a-z0-9]{1,12})?$", var.name))
    error_message = "Use a dedicated ClearCheck demo name."
  }
}

variable "operator_cidr" {
  description = "One trusted operator IPv4 address in /32 notation. Never use 0.0.0.0/0."
  type        = string

  validation {
    condition     = can(cidrhost(var.operator_cidr, 0)) && can(regex("^[0-9.]+/32$", var.operator_cidr)) && var.operator_cidr != "0.0.0.0/32"
    error_message = "Supply the trusted operator IPv4 /32 CIDR."
  }
}

variable "operator_role_arn" {
  description = "Existing IAM role explicitly authorized to administer this demo cluster."
  type        = string

  validation {
    condition     = can(regex("^arn:aws:iam::[0-9]{12}:role/.+$", var.operator_role_arn))
    error_message = "Supply an IAM role ARN, not an assumed-role session ARN."
  }
}

variable "allow_demo_provisioning" {
  description = "Explicit acknowledgement that this ephemeral environment creates billable resources."
  type        = bool
  default     = false
}
