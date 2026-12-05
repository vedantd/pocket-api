output "cluster_name" {
  value = aws_eks_cluster.demo.name
}

output "database_address" {
  value = aws_db_instance.demo.address
}

output "database_master_secret_arn" {
  value = aws_db_instance.demo.master_user_secret[0].secret_arn
}

output "image_repositories" {
  value = { for name, repository in aws_ecr_repository.images : name => repository.repository_url }
}

output "database_subnet_cidrs" {
  value = aws_subnet.database[*].cidr_block
}
