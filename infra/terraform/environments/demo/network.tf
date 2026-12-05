data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  azs = slice(data.aws_availability_zones.available.names, 0, 2)
}

resource "aws_vpc" "demo" {
  cidr_block           = "10.72.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true

  lifecycle {
    precondition {
      condition     = var.allow_demo_provisioning
      error_message = "Explicit operator approval is required before planning billable demo infrastructure."
    }
  }
}

resource "aws_internet_gateway" "demo" {
  vpc_id = aws_vpc.demo.id
}

resource "aws_subnet" "public" {
  count                   = 2
  vpc_id                  = aws_vpc.demo.id
  availability_zone       = local.azs[count.index]
  cidr_block              = cidrsubnet(aws_vpc.demo.cidr_block, 8, count.index)
  map_public_ip_on_launch = false
}

resource "aws_subnet" "nodes" {
  count             = 2
  vpc_id            = aws_vpc.demo.id
  availability_zone = local.azs[count.index]
  cidr_block        = cidrsubnet(aws_vpc.demo.cidr_block, 4, count.index + 1)
}

resource "aws_subnet" "database" {
  count             = 2
  vpc_id            = aws_vpc.demo.id
  availability_zone = local.azs[count.index]
  cidr_block        = cidrsubnet(aws_vpc.demo.cidr_block, 8, count.index + 48)
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.demo.id
}

resource "aws_route" "public" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.demo.id
}

resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# One NAT for an ephemeral demo. This is a cost/availability tradeoff, not HA.
resource "aws_eip" "nat" {
  domain = "vpc"
}

resource "aws_nat_gateway" "demo" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.public[0].id
  depends_on    = [aws_internet_gateway.demo]
}

resource "aws_route_table" "nodes" {
  vpc_id = aws_vpc.demo.id
}

resource "aws_route" "nodes" {
  route_table_id         = aws_route_table.nodes.id
  destination_cidr_block = "0.0.0.0/0"
  nat_gateway_id         = aws_nat_gateway.demo.id
}

resource "aws_route_table_association" "nodes" {
  count          = 2
  subnet_id      = aws_subnet.nodes[count.index].id
  route_table_id = aws_route_table.nodes.id
}

# Database subnets do not have an internet/NAT route.
resource "aws_route_table" "database" {
  vpc_id = aws_vpc.demo.id
}

resource "aws_route_table_association" "database" {
  count          = 2
  subnet_id      = aws_subnet.database[count.index].id
  route_table_id = aws_route_table.database.id
}
