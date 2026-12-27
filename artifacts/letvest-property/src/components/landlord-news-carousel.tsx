import { useCallback, useEffect, useMemo, useState } from "react";
import useEmblaCarousel from "embla-carousel-react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Newspaper,
  Pause,
  Play,
  Radio,
} from "lucide-react";

export interface LandlordNewsArticle {
  id: string;
  title: string;
  summary: string;
  source: string;
  category: string;
  publishedAt: string;
  url: string;
  image: string;
  fallbackImage: string;
}

interface LandlordNewsFeed {
  updatedAt: string;
  provider: string;
  articleCount: number;
  articles: LandlordNewsArticle[];
}

const asset = (path: string) =>
  path.startsWith("http://") || path.startsWith("https://")
    ? path
    : `${import.meta.env.BASE_URL}${path.replace(/^\//, "")}`;

function formatPublishedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Recent";
  const now = Date.now();
  const diffHours = Math.floor((now - date.getTime()) / (1000 * 60 * 60));
  if (diffHours >= 0 && diffHours < 1) return "Just now";
  if (diffHours >= 1 && diffHours < 24) return `${diffHours}h ago`;
  if (diffHours >= 24 && diffHours < 48) return "Yesterday";
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatUpdatedTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Updated recently";
  return `Updated ${date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })} at ${date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

function NewsCardImage({
  src,
  fallback,
  alt,
  category,
}: {
  src: string;
  fallback: string;
  alt: string;
  category: string;
}) {
  const [imgSrc, setImgSrc] = useState(() => asset(src));

  useEffect(() => {
    setImgSrc(asset(src));
  }, [src]);

  return (
    <div className="live-news-media">
      <img
        src={imgSrc}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => {
          const next = asset(fallback || "images/landlord-guides-hero.png");
          if (imgSrc !== next) setImgSrc(next);
        }}
      />
      <span className="live-news-category-badge">{category}</span>
    </div>
  );
}

export function LandlordNewsCarousel() {
  const [feed, setFeed] = useState<LandlordNewsFeed | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [autoPlay, setAutoPlay] = useState(true);
  const [isHovered, setIsHovered] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [scrollSnaps, setScrollSnaps] = useState<number[]>([]);

  const [emblaRef, emblaApi] = useEmblaCarousel({
    align: "start",
    loop: true,
    slidesToScroll: 1,
  });

  useEffect(() => {
    let active = true;
    const cacheBucket = Math.floor(Date.now() / (5 * 60 * 1000));
    fetch(`${import.meta.env.BASE_URL}data/uk-landlord-news.json?v=${cacheBucket}`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<LandlordNewsFeed>;
      })
      .then((data) => {
        if (!active) return;
        setFeed(data);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError("Live UK landlord news is temporarily unavailable.");
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const categories = useMemo(() => {
    if (!feed?.articles?.length) return ["All"];
    const unique = Array.from(new Set(feed.articles.map((a) => a.category)));
    return ["All", ...unique];
  }, [feed]);

  const visibleArticles = useMemo(() => {
    if (!feed?.articles?.length) return [];
    if (selectedCategory === "All") return feed.articles;
    return feed.articles.filter((a) => a.category === selectedCategory);
  }, [feed, selectedCategory]);

  const onSelect = useCallback(() => {
    if (!emblaApi) return;
    setSelectedIndex(emblaApi.selectedScrollSnap());
  }, [emblaApi]);

  useEffect(() => {
    if (!emblaApi) return;
    setScrollSnaps(emblaApi.scrollSnapList());
    onSelect();
    emblaApi.on("select", onSelect);
    emblaApi.on("reInit", () => {
      setScrollSnaps(emblaApi.scrollSnapList());
      onSelect();
    });
  }, [emblaApi, onSelect]);

  useEffect(() => {
    if (!emblaApi) return;
    emblaApi.reInit();
    emblaApi.scrollTo(0);
  }, [emblaApi, selectedCategory, visibleArticles.length]);

  useEffect(() => {
    if (!emblaApi || !autoPlay || isHovered || visibleArticles.length <= 1) {
      return;
    }
    const timer = window.setInterval(() => {
      emblaApi.scrollNext();
    }, 3500);
    return () => window.clearInterval(timer);
  }, [emblaApi, autoPlay, isHovered, visibleArticles.length]);

  const scrollPrev = useCallback(() => emblaApi?.scrollPrev(), [emblaApi]);
  const scrollNext = useCallback(() => emblaApi?.scrollNext(), [emblaApi]);

  return (
    <section
      className="live-news-section"
      aria-labelledby="live-uk-landlord-news-heading"
    >
      <div className="live-news-header">
        <div className="live-news-title-group">
          <div className="live-news-badge-row">
            <span className="live-pulse-pill">
              <Radio size={13} aria-hidden="true" />
              Live UK Landlord Feed
            </span>
            {feed?.updatedAt && (
              <span className="live-updated-stamp">
                <Clock size={13} aria-hidden="true" />
                {formatUpdatedTimestamp(feed.updatedAt)}
              </span>
            )}
          </div>
          <h2 id="live-uk-landlord-news-heading" className="display">
            Latest UK landlord &amp; property news
          </h2>
          <p className="live-news-subtitle">
            Automatically updated UK landlord headlines covering tenancy reform,
            buy-to-let finance, HMO licensing, and private rented sector
            compliance.
          </p>
        </div>

        <div className="live-news-controls" aria-label="Carousel controls">
          <button
            type="button"
            className="live-news-nav-btn"
            onClick={() => setAutoPlay((v) => !v)}
            aria-label={autoPlay ? "Pause news carousel" : "Play news carousel"}
            title={autoPlay ? "Pause auto-scroll" : "Resume auto-scroll"}
          >
            {autoPlay ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <button
            type="button"
            className="live-news-nav-btn"
            onClick={scrollPrev}
            aria-label="Previous news story"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            className="live-news-nav-btn"
            onClick={scrollNext}
            aria-label="Next news story"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      {categories.length > 1 && (
        <div
          className="live-news-filters"
          role="tablist"
          aria-label="Filter UK landlord news by category"
        >
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={selectedCategory === cat}
              className={`live-news-filter-pill${
                selectedCategory === cat ? " is-active" : ""
              }`}
              onClick={() => setSelectedCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="live-news-skeleton-grid" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div className="live-news-skeleton-card" key={i} />
          ))}
        </div>
      ) : error || visibleArticles.length === 0 ? (
        <div className="live-news-empty">
          <Newspaper size={24} aria-hidden="true" />
          <p>{error || "No UK landlord stories found for this category yet."}</p>
        </div>
      ) : (
        <>
          <div className="live-news-viewport" ref={emblaRef}>
            <div className="live-news-track">
              {visibleArticles.map((article) => (
                <article
                  className="live-news-slide"
                  key={article.id}
                  onMouseEnter={() => setIsHovered(true)}
                  onMouseLeave={() => setIsHovered(false)}
                >
                  <div className="live-news-card">
                    <NewsCardImage
                      src={article.image}
                      fallback={article.fallbackImage}
                      alt={article.title}
                      category={article.category}
                    />
                    <div className="live-news-body">
                      <div className="live-news-meta">
                        <span className="live-news-source">{article.source}</span>
                        <span aria-hidden="true">·</span>
                        <time dateTime={article.publishedAt}>
                          {formatPublishedDate(article.publishedAt)}
                        </time>
                      </div>
                      <h3>
                        <a
                          href={article.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {article.title}
                        </a>
                      </h3>
                      <p className="live-news-summary">{article.summary}</p>
                      <a
                        href={article.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="live-news-read-link"
                      >
                        <span>Read full story</span>
                        <ArrowUpRight size={16} aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>

          {scrollSnaps.length > 1 && (
            <div className="live-news-dots" aria-label="Carousel slide indicator">
              {scrollSnaps.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={`live-news-dot${
                    idx === selectedIndex ? " is-active" : ""
                  }`}
                  onClick={() => emblaApi?.scrollTo(idx)}
                  aria-label={`Go to slide ${idx + 1}`}
                  aria-current={idx === selectedIndex ? "true" : undefined}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
