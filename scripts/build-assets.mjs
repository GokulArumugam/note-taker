import fs from "node:fs";
import path from "node:path";
import * as si from "simple-icons";

const LUCIDE_DIR = "node_modules/lucide-static/icons";

const brandCandidates = [
  ["apachespark", "Apache Spark", "data", "spark pyspark etl"],
  ["apachekafka", "Apache Kafka", "data", "kafka streaming events"],
  ["databricks", "Databricks", "warehouse", "databricks lakehouse delta"],
  ["snowflake", "Snowflake", "warehouse", "snowflake warehouse"],
  ["apacheairflow", "Apache Airflow", "data", "airflow dag orchestration"],
  ["apachehive", "Apache Hive", "data", "hive hiveql warehouse"],
  ["apacheflink", "Apache Flink", "data", "flink streaming"],
  ["apachenifi", "Apache NiFi", "data", "nifi flow"],
  ["apachehadoop", "Apache Hadoop", "data", "hadoop hdfs"],
  ["apachehbase", "Apache HBase", "warehouse", "hbase nosql"],
  ["apachecassandra", "Apache Cassandra", "warehouse", "cassandra nosql"],
  ["clickhouse", "ClickHouse", "warehouse", "clickhouse olap"],
  ["duckdb", "DuckDB", "warehouse", "duckdb analytics"],
  ["postgresql", "PostgreSQL", "warehouse", "postgres sql database"],
  ["mysql", "MySQL", "warehouse", "mysql sql database"],
  ["mongodb", "MongoDB", "warehouse", "mongo nosql document"],
  ["redis", "Redis", "warehouse", "redis cache"],
  ["sqlite", "SQLite", "warehouse", "sqlite database"],
  ["mariadb", "MariaDB", "warehouse", "mariadb database"],
  ["googlebigquery", "BigQuery", "warehouse", "bigquery gcp warehouse"],
  ["apachesuperset", "Apache Superset", "bi", "superset bi dashboard"],
  ["looker", "Looker", "bi", "looker bi"],
  ["grafana", "Grafana", "bi", "grafana observability dashboard"],
  ["prometheus", "Prometheus", "bi", "prometheus metrics monitoring"],
  ["datadog", "Datadog", "bi", "datadog observability"],
  ["metabase", "Metabase", "bi", "metabase bi"],
  ["elasticsearch", "Elasticsearch", "warehouse", "elastic search kibana"],
  ["trino", "Trino", "data", "trino presto query engine"],
  ["prefect", "Prefect", "data", "prefect orchestration"],
  ["googlecloud", "Google Cloud", "cloud", "gcp google cloud"],
  ["docker", "Docker", "cloud", "docker container"],
  ["kubernetes", "Kubernetes", "cloud", "k8s kubernetes"],
  ["terraform", "Terraform", "cloud", "terraform iac"],
  ["git", "Git", "software", "git version control"],
  ["github", "GitHub", "software", "github git"],
  ["gitlab", "GitLab", "software", "gitlab git"],
  ["jupyter", "Jupyter", "data", "jupyter notebook"],
  ["pandas", "pandas", "data", "pandas python dataframe"],
  ["numpy", "NumPy", "data", "numpy python"],
  ["apacheparquet", "Parquet", "data", "parquet columnar file"],
  ["supabase", "Supabase", "warehouse", "supabase postgres"],
];

const customBrands = [
  ["aws", "AWS", "cloud", "aws amazon web services", "AWS"],
  ["s3", "Amazon S3", "cloud", "s3 bucket object storage aws", "S3"],
  ["azure", "Azure", "cloud", "microsoft azure cloud", "AZ"],
  ["dbt", "dbt", "data", "dbt data build tool transform", "dbt"],
  ["iceberg", "Apache Iceberg", "data", "iceberg table format lakehouse", "ICE"],
  ["redshift", "Amazon Redshift", "warehouse", "redshift warehouse aws", "RS"],
  ["sqlserver", "SQL Server", "warehouse", "microsoft sql server database", "SQL"],
  ["oracle", "Oracle", "warehouse", "oracle database", "ORA"],
  ["tableau", "Tableau", "bi", "tableau bi visualization", "TBL"],
  ["powerbi", "Power BI", "bi", "power bi microsoft dashboard", "PBI"],
];

const lucideIcons = [
  ["database", "Database", "warehouse", "db sql store storage"],
  ["table-2", "Table", "warehouse", "dataset rows columns"],
  ["table", "Grid Table", "diagram", "grid table layout"],
  ["server", "Server", "software", "service host compute"],
  ["cloud", "Cloud", "cloud", "internet saas"],
  ["cloud-upload", "Upload", "cloud", "ingest upload"],
  ["cloud-download", "Download", "cloud", "egress download"],
  ["hard-drive", "Disk", "cloud", "storage disk volume"],
  ["network", "Network", "software", "network topology"],
  ["boxes", "Services", "software", "microservices services"],
  ["box", "Container", "software", "container service"],
  ["layers", "Layers", "software", "layers stack"],
  ["workflow", "Workflow", "software", "workflow pipeline dag"],
  ["git-branch", "Branch", "software", "git branch version"],
  ["git-merge", "Merge", "software", "merge join git"],
  ["terminal", "Terminal", "software", "cli shell terminal"],
  ["code-xml", "Code", "software", "code api"],
  ["bug", "Bug", "software", "bug defect"],
  ["file-text", "File", "software", "file document note"],
  ["folder", "Folder", "software", "folder directory"],
  ["link", "Link", "software", "link url"],
  ["webhook", "Webhook", "software", "webhook event callback"],
  ["user", "User", "diagram", "person actor user"],
  ["users", "Users", "diagram", "team users"],
  ["lock", "Lock", "software", "security auth lock"],
  ["key-round", "Key", "software", "key auth token"],
  ["shield-check", "Security", "software", "security shield"],
  ["gauge", "Gauge", "bi", "metric gauge performance"],
  ["chart-line", "Line Chart", "bi", "chart metric timeseries"],
  ["chart-bar", "Bar Chart", "bi", "chart analytics"],
  ["chart-pie", "Pie Chart", "bi", "chart share"],
  ["clock", "Clock", "diagram", "time schedule cron"],
  ["search", "Search", "software", "search query"],
  ["settings", "Settings", "software", "settings config gear"],
  ["cpu", "CPU", "software", "compute cpu processor"],
  ["memory-stick", "Memory", "software", "memory ram"],
  ["clipboard-list", "Queue", "software", "queue backlog tasks"],
  ["list-tree", "Hierarchy", "diagram", "tree hierarchy"],
  ["route", "Route", "software", "route path router"],
  ["share-2", "Distribute", "software", "fanout distribute"],
  ["mail", "Message", "software", "mail event message"],
  ["message-square", "Chat", "software", "chat message"],
  ["radio", "Stream", "data", "stream event radio"],
  ["repeat", "Retry", "software", "retry loop"],
  ["sliders-horizontal", "Config", "software", "config settings"],
  ["sparkles", "Sparkles", "diagram", "idea magic sparkle"],
  ["zap", "Event", "data", "event trigger lightning"],
  ["filter", "Filter", "data", "filter select where"],
  ["funnel", "Funnel", "data", "funnel ingestion"],
  ["move-right", "Flow", "diagram", "flow arrow direction"],
  ["split", "Split", "software", "split branch fork"],
  ["merge", "Merge", "software", "merge join"],
  ["braces", "JSON", "software", "json braces payload"],
  ["binary", "Binary", "software", "binary bits"],
  ["monitor", "Client", "diagram", "client monitor screen"],
  ["wifi", "Edge", "diagram", "edge wifi network"],
  ["refresh-cw", "Sync", "software", "sync refresh"],
  ["check-circle", "Success", "diagram", "check success"],
  ["alert-triangle", "Warning", "diagram", "warning alert"],
  ["info", "Info", "diagram", "info note"],
  ["flag", "Flag", "diagram", "flag milestone"],
  ["target", "Goal", "diagram", "target goal"],
  ["puzzle", "Plugin", "software", "plugin integration"],
  ["package", "Package", "software", "package artifact"],
  ["archive", "Archive", "cloud", "archive cold storage"],
  ["bookmark", "Bookmark", "diagram", "bookmark save"],
  ["book-open", "Docs", "software", "docs documentation"],
  ["pen-tool", "Design", "diagram", "design pen"],
  ["shapes", "Shapes", "diagram", "shapes geometry"],
  ["circle", "Circle", "diagram", "circle round"],
  ["square", "Square", "diagram", "square box"],
  ["diamond", "Diamond", "diagram", "diamond decision"],
  ["triangle", "Triangle", "diagram", "triangle"],
  ["hexagon", "Hexagon", "diagram", "hexagon"],
  ["cylinder", "Store", "diagram", "cylinder store database"],
  ["globe", "Globe", "cloud", "globe region internet"],
];

const entries = [];

for (const [slug, name, category, keywords] of brandCandidates) {
  const key = "si" + slug.charAt(0).toUpperCase() + slug.slice(1);
  const icon = si[key];
  if (!icon) {
    console.warn("missing brand", slug);
    continue;
  }
  entries.push({
    id: slug,
    name,
    category,
    kind: "brand",
    keywords,
    svg: `<path d="${icon.path}" fill="currentColor"/>`,
  });
}

for (const [id, name, category, keywords, label] of customBrands) {
  const fontSize = label.length > 3 ? 5.4 : 6.8;
  entries.push({
    id,
    name,
    category,
    kind: "badge",
    keywords,
    svg:
      `<rect x="1.3" y="4.2" width="21.4" height="15.6" rx="3.2" fill="none" stroke="currentColor" stroke-width="1.4"/>` +
      `<text x="12" y="14.7" text-anchor="middle" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="${fontSize}" font-weight="700" letter-spacing="-0.2" fill="currentColor" stroke="none">${label}</text>`,
  });
}

for (const [file, name, category, keywords] of lucideIcons) {
  const filePath = path.join(LUCIDE_DIR, `${file}.svg`);
  if (!fs.existsSync(filePath)) {
    console.warn("missing lucide", file);
    continue;
  }
  const raw = fs.readFileSync(filePath, "utf8");
  const inner = raw
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^[\s\S]*?<svg[^>]*>/, "")
    .replace(/<\/svg>[\s\S]*$/, "")
    .trim();
  entries.push({
    id: file,
    name,
    category,
    kind: "line",
    keywords,
    svg: inner,
  });
}

fs.mkdirSync("src/assets", { recursive: true });
fs.writeFileSync("src/assets/library.json", JSON.stringify(entries, null, 2));
console.log(`wrote ${entries.length} assets`);
console.log("categories", [...new Set(entries.map((e) => e.category))]);
