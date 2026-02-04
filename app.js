const { useEffect, useMemo, useRef, useState } = React;

const DEFAULT_INPUTS = {
  initialInvestment: "30000",
  herdSize: "100",
  purchaseWeight: "300",
  saleWeight: "420",
  liveWeightPrice: "0.80",
  holdingPeriodMonths: "18",
  operatingCostPerHead: "180",
  reinvestmentRatio: "100",
  projectionYears: "7",
};

const FALLBACKS = {
  badlarRate: 0.65,
  spAnnualRate: 0.07,
  spIndexLevel: 10000,
  cattlePriceArs: 1500,
};

const numberFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});

const compactUsd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 2,
});

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});

const percentFormatter = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});

const PROXY_PREFIX = "https://api.allorigins.win/raw?url=";

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

const toNumber = (value, fallback) => {
  const numeric = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(numeric) ? numeric : fallback;
};

const parseInputs = (raw) => {
  const initialInvestment = Math.max(0, toNumber(raw.initialInvestment, 30000));
  const herdSize = Math.max(1, toNumber(raw.herdSize, 100));
  const purchaseWeight = Math.max(1, toNumber(raw.purchaseWeight, 300));
  const saleWeight = Math.max(
    purchaseWeight,
    toNumber(raw.saleWeight, 420)
  );
  const liveWeightPrice = Math.max(0, toNumber(raw.liveWeightPrice, 0.8));
  const holdingPeriodMonths = Math.max(
    1,
    toNumber(raw.holdingPeriodMonths, 18)
  );
  const operatingCostPerHead = Math.max(
    0,
    toNumber(raw.operatingCostPerHead, 180)
  );
  const reinvestmentRatio = clamp(
    toNumber(raw.reinvestmentRatio, 100) / 100,
    0,
    1
  );
  const projectionYears = Math.max(5, Math.round(toNumber(raw.projectionYears, 7)));

  return {
    initialInvestment,
    herdSize,
    purchaseWeight,
    saleWeight,
    liveWeightPrice,
    holdingPeriodMonths,
    operatingCostPerHead,
    reinvestmentRatio,
    projectionYears,
  };
};

const buildSeries = (startValue, annualRate, reinvestmentRatio, years) => {
  const series = [];
  let value = startValue;
  for (let year = 0; year <= years; year += 1) {
    series.push({ year, value });
    value = value * (1 + annualRate * reinvestmentRatio);
  }
  return series;
};

const summarizeSeries = (series, initialValue) => {
  const finalValue = series[series.length - 1]?.value ?? initialValue;
  const roi = initialValue > 0 ? finalValue / initialValue - 1 : 0;
  return { finalValue, roi };
};

const buildChartPaths = (series, width, height, padding) => {
  if (!series || series.length === 0) {
    return { line: "", area: "" };
  }

  const values = series.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;

  const points = series.map((point, index) => {
    const x = padding + (index / (series.length - 1)) * (width - padding * 2);
    const y =
      height -
      padding -
      ((point.value - min) / range) * (height - padding * 2);
    return { x, y };
  });

  const line = points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
    .join(" ");

  const area = `${line} L ${points[points.length - 1].x} ${
    height - padding
  } L ${points[0].x} ${height - padding} Z`;

  return { line, area };
};

const fetchJson = async (url) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }
  return response.json();
};

const fetchText = async (url) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }
  return response.text();
};

const tryUrls = async (urls, fetcher) => {
  for (const base of urls) {
    const attempts = [base, `${PROXY_PREFIX}${encodeURIComponent(base)}`];
    for (const attempt of attempts) {
      try {
        const data = await fetcher(attempt);
        return { data, source: base, viaProxy: attempt !== base };
      } catch (error) {
        continue;
      }
    }
  }
  throw new Error("All sources failed");
};

const parseBcraIndicators = (payload) => {
  const list = payload?.results ?? payload?.data ?? payload;
  if (!Array.isArray(list)) {
    throw new Error("Unexpected indicators format");
  }

  const badlarItem = list.find((item) =>
    /badlar/i.test(item?.descripcion || item?.denominacion || item?.titulo || "")
  );

  const fxItem = list.find((item) =>
    /tipo de cambio|a3500|mayorista|referencia/i.test(
      item?.descripcion || item?.denominacion || item?.titulo || ""
    )
  );

  const badlarRate = toNumber(
    badlarItem?.valor ?? badlarItem?.value ?? badlarItem?.Valor,
    null
  );

  const fxRate = toNumber(
    fxItem?.valor ?? fxItem?.value ?? fxItem?.Valor,
    null
  );

  return {
    badlarRate: Number.isFinite(badlarRate) ? badlarRate / 100 : null,
    badlarDate: badlarItem?.fecha || badlarItem?.Fecha || null,
    fxRate: Number.isFinite(fxRate) ? fxRate : null,
  };
};

const fetchBcraIndicators = async () => {
  const { data, source, viaProxy } = await tryUrls(
    ["https://api.bcra.gob.ar/estadisticas/v1/indicadoresprincipales"],
    fetchJson
  );

  const parsed = parseBcraIndicators(data);

  return {
    ...parsed,
    source,
    viaProxy,
  };
};

const parseCattlePrice = (payload) => {
  if (Array.isArray(payload)) {
    const lastEntry = payload[payload.length - 1];
    const value = toNumber(
      lastEntry?.valor ?? lastEntry?.value ?? lastEntry?.close,
      null
    );
    return Number.isFinite(value) ? value : null;
  }

  const seriesData =
    payload?.series?.[0]?.data ||
    payload?.data ||
    payload?.results?.[0]?.data;

  if (Array.isArray(seriesData) && seriesData.length > 0) {
    const lastPoint = seriesData[seriesData.length - 1];
    const value = toNumber(lastPoint?.[1] ?? lastPoint?.value, null);
    return Number.isFinite(value) ? value : null;
  }

  const directValue = toNumber(payload?.precio ?? payload?.price, null);
  return Number.isFinite(directValue) ? directValue : null;
};

const fetchCattlePrice = async () => {
  const sources = [
    "https://api.estadisticasbcra.com/novillo",
    "https://apis.datos.gob.ar/series/api/series?ids=novillo",
  ];

  const { data, source, viaProxy } = await tryUrls(sources, fetchJson);
  const cattlePrice = parseCattlePrice(data);

  if (!Number.isFinite(cattlePrice)) {
    throw new Error("Cattle price not found");
  }

  return { cattlePrice, source, viaProxy };
};

const parseSp500Csv = (csvText) => {
  const rows = csvText.trim().split("\n").filter(Boolean);
  if (rows.length < 2) {
    throw new Error("Not enough S&P data");
  }

  const records = rows.slice(1).map((row) => {
    const [date, , , , close] = row.split(",");
    return {
      date,
      close: toNumber(close, null),
    };
  });

  const cleaned = records.filter((record) => Number.isFinite(record.close));
  if (cleaned.length === 0) {
    throw new Error("No usable S&P data");
  }

  const latest = cleaned[cleaned.length - 1];
  const yearAgo = cleaned[cleaned.length - 13] || cleaned[0];
  const annualRate = yearAgo
    ? latest.close / yearAgo.close - 1
    : FALLBACKS.spAnnualRate;

  return {
    indexLevel: latest.close,
    annualRate,
    lastDate: latest.date,
  };
};

const fetchSp500Tr = async () => {
  const sources = [
    "https://stooq.com/q/d/l/?s=%5Espxtr&i=m",
    "https://stooq.pl/q/d/l/?s=%5Espxtr&i=m",
  ];
  const { data, source, viaProxy } = await tryUrls(sources, fetchText);
  const parsed = parseSp500Csv(data);
  return { ...parsed, source, viaProxy };
};

const deriveCattleAnnualRate = (inputs, priceUsd) => {
  const holdingYears = inputs.holdingPeriodMonths / 12;
  if (!holdingYears || holdingYears <= 0) {
    return 0;
  }

  const purchaseCost = inputs.purchaseWeight * priceUsd;
  const saleRevenue = inputs.saleWeight * priceUsd;
  const operatingCost = inputs.operatingCostPerHead * holdingYears;
  const cycleProfit = saleRevenue - purchaseCost - operatingCost;
  if (purchaseCost <= 0) {
    return 0;
  }

  const cycleRoi = cycleProfit / purchaseCost;
  return cycleRoi / holdingYears;
};

const LineChart = ({ title, series, previousSeries, seriesKey }) => {
  const width = 560;
  const height = 200;
  const padding = 24;

  const currentPaths = useMemo(
    () => buildChartPaths(series, width, height, padding),
    [series]
  );
  const previousPaths = useMemo(
    () =>
      previousSeries
        ? buildChartPaths(previousSeries, width, height, padding)
        : null,
    [previousSeries]
  );

  const finalValue = series?.[series.length - 1]?.value ?? 0;

  return (
    <div className="panel chart-card">
      <div className="chart-header">
        <h3>{title}</h3>
        <span className="chart-value">{compactUsd.format(finalValue)}</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img">
        <g className="chart-grid">
          {[0, 0.5, 1].map((ratio) => (
            <line
              key={ratio}
              x1={padding}
              x2={width - padding}
              y1={padding + ratio * (height - padding * 2)}
              y2={padding + ratio * (height - padding * 2)}
            />
          ))}
        </g>
        {previousPaths?.line && (
          <path
            className="chart-line fade-out"
            d={previousPaths.line}
            key={`prev-${seriesKey}`}
          />
        )}
        {currentPaths.area && (
          <path
            className="chart-area fade-in"
            d={currentPaths.area}
            key={`area-${seriesKey}`}
          />
        )}
        <path
          className="chart-line fade-in"
          d={currentPaths.line}
          key={`line-${seriesKey}`}
        />
      </svg>
      <div className="chart-footer">
        <span>Year 0</span>
        <span>Year {series?.length ? series.length - 1 : 0}</span>
      </div>
    </div>
  );
};

const SummaryCard = ({ title, summary }) => (
  <div className="panel summary-card">
    <div className="tag">{title}</div>
    <div className="summary-value">{usdFormatter.format(summary.finalValue)}</div>
    <div className="summary-roi">
      ROI: {percentFormatter.format(summary.roi)}
    </div>
  </div>
);

const App = () => {
  const [inputs, setInputs] = useState(DEFAULT_INPUTS);
  const [market, setMarket] = useState({
    badlarRate: null,
    badlarStatus: "idle",
    spIndexLevel: null,
    spAnnualRate: null,
    spStatus: "idle",
    cattlePriceArs: null,
    cattleStatus: "idle",
    usdArsRate: null,
    fxStatus: "idle",
    updatedAt: null,
  });
  const [projectionData, setProjectionData] = useState(null);
  const [previousProjectionData, setPreviousProjectionData] = useState(null);
  const [chartVersion, setChartVersion] = useState(0);
  const [loading, setLoading] = useState(false);
  const fadeTimer = useRef(null);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setInputs((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const updateCharts = (nextData) => {
    setPreviousProjectionData(projectionData);
    setProjectionData(nextData);
    setChartVersion((prev) => prev + 1);
    if (fadeTimer.current) {
      clearTimeout(fadeTimer.current);
    }
    fadeTimer.current = setTimeout(() => {
      setPreviousProjectionData(null);
    }, 700);
  };

  const runProjection = async (event) => {
    if (event?.preventDefault) {
      event.preventDefault();
    }

    setLoading(true);
    const parsedInputs = parseInputs(inputs);

    const [bcraResult, spResult, cattleResult] = await Promise.allSettled([
      fetchBcraIndicators(),
      fetchSp500Tr(),
      fetchCattlePrice(),
    ]);

    const nextMarket = {
      badlarRate:
        bcraResult.status === "fulfilled" && bcraResult.value.badlarRate !== null
          ? bcraResult.value.badlarRate
          : FALLBACKS.badlarRate,
      badlarStatus:
        bcraResult.status === "fulfilled" && bcraResult.value.badlarRate !== null
          ? "live"
          : "fallback",
      usdArsRate:
        bcraResult.status === "fulfilled" && bcraResult.value.fxRate !== null
          ? bcraResult.value.fxRate
          : null,
      fxStatus:
        bcraResult.status === "fulfilled" && bcraResult.value.fxRate !== null
          ? "live"
          : "fallback",
      spIndexLevel:
        spResult.status === "fulfilled" && spResult.value.indexLevel !== null
          ? spResult.value.indexLevel
          : FALLBACKS.spIndexLevel,
      spAnnualRate:
        spResult.status === "fulfilled" && spResult.value.annualRate !== null
          ? spResult.value.annualRate
          : FALLBACKS.spAnnualRate,
      spStatus:
        spResult.status === "fulfilled" && spResult.value.indexLevel !== null
          ? "live"
          : "fallback",
      cattlePriceArs:
        cattleResult.status === "fulfilled" &&
        Number.isFinite(cattleResult.value.cattlePrice)
          ? cattleResult.value.cattlePrice
          : FALLBACKS.cattlePriceArs,
      cattleStatus:
        cattleResult.status === "fulfilled" &&
        Number.isFinite(cattleResult.value.cattlePrice)
          ? "live"
          : "fallback",
      updatedAt:
        bcraResult.status === "fulfilled" ? bcraResult.value.badlarDate : null,
    };

    const cattlePriceUsd =
      nextMarket.cattlePriceArs && nextMarket.usdArsRate
        ? nextMarket.cattlePriceArs / nextMarket.usdArsRate
        : parsedInputs.liveWeightPrice;

    const cattleAnnualRate = deriveCattleAnnualRate(
      parsedInputs,
      cattlePriceUsd
    );

    const series = {
      cattle: buildSeries(
        parsedInputs.initialInvestment,
        cattleAnnualRate,
        parsedInputs.reinvestmentRatio,
        parsedInputs.projectionYears
      ),
      sp500: buildSeries(
        parsedInputs.initialInvestment,
        nextMarket.spAnnualRate,
        parsedInputs.reinvestmentRatio,
        parsedInputs.projectionYears
      ),
      deposit: buildSeries(
        parsedInputs.initialInvestment,
        nextMarket.badlarRate,
        parsedInputs.reinvestmentRatio,
        parsedInputs.projectionYears
      ),
    };

    updateCharts({
      series,
      summaries: {
        cattle: summarizeSeries(series.cattle, parsedInputs.initialInvestment),
        sp500: summarizeSeries(series.sp500, parsedInputs.initialInvestment),
        deposit: summarizeSeries(series.deposit, parsedInputs.initialInvestment),
      },
      assumptions: {
        cattlePriceUsd,
        cattleAnnualRate,
      },
      inputs: parsedInputs,
    });

    setMarket(nextMarket);
    setLoading(false);
  };

  useEffect(() => {
    runProjection();
    return () => {
      if (fadeTimer.current) {
        clearTimeout(fadeTimer.current);
      }
    };
  }, []);

  const currentSummaries = projectionData?.summaries;
  const parsedInputs = projectionData?.inputs || parseInputs(inputs);

  return (
    <main>
      <header>
        <h1>Investment Projection Comparison</h1>
        <p>
          Compare cattle reinvestment, S&amp;P 500 total return, and Argentine
          fixed deposits with one consistent reinvestment rule.
        </p>
      </header>

      <div className="grid grid-2">
        <div className="panel">
          <h2>Inputs</h2>
          <form onSubmit={runProjection}>
            <div className="field">
              <label htmlFor="initialInvestment">Initial investment (USD)</label>
              <input
                id="initialInvestment"
                name="initialInvestment"
                type="number"
                min="0"
                step="100"
                placeholder="30000"
                value={inputs.initialInvestment}
                onChange={handleChange}
              />
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor="herdSize">Herd size (head)</label>
                <input
                  id="herdSize"
                  name="herdSize"
                  type="number"
                  min="1"
                  step="1"
                  placeholder="100"
                  value={inputs.herdSize}
                  onChange={handleChange}
                />
              </div>
              <div className="field">
                <label htmlFor="purchaseWeight">Purchase weight (kg)</label>
                <input
                  id="purchaseWeight"
                  name="purchaseWeight"
                  type="number"
                  min="1"
                  step="1"
                  placeholder="300"
                  value={inputs.purchaseWeight}
                  onChange={handleChange}
                />
              </div>
              <div className="field">
                <label htmlFor="saleWeight">Sale weight (kg)</label>
                <input
                  id="saleWeight"
                  name="saleWeight"
                  type="number"
                  min="1"
                  step="1"
                  placeholder="420"
                  value={inputs.saleWeight}
                  onChange={handleChange}
                />
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor="liveWeightPrice">Live-weight price (USD/kg)</label>
                <input
                  id="liveWeightPrice"
                  name="liveWeightPrice"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.80"
                  value={inputs.liveWeightPrice}
                  onChange={handleChange}
                />
              </div>
              <div className="field">
                <label htmlFor="holdingPeriodMonths">Holding period (months)</label>
                <input
                  id="holdingPeriodMonths"
                  name="holdingPeriodMonths"
                  type="number"
                  min="1"
                  step="1"
                  placeholder="18"
                  value={inputs.holdingPeriodMonths}
                  onChange={handleChange}
                />
              </div>
              <div className="field">
                <label htmlFor="operatingCostPerHead">
                  Operating cost (USD/head/year)
                </label>
                <input
                  id="operatingCostPerHead"
                  name="operatingCostPerHead"
                  type="number"
                  min="0"
                  step="1"
                  placeholder="180"
                  value={inputs.operatingCostPerHead}
                  onChange={handleChange}
                />
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor="reinvestmentRatio">Reinvestment ratio (%)</label>
                <input
                  id="reinvestmentRatio"
                  name="reinvestmentRatio"
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  placeholder="100"
                  value={inputs.reinvestmentRatio}
                  onChange={handleChange}
                />
              </div>
              <div className="field">
                <label htmlFor="projectionYears">Projection years (min 5)</label>
                <input
                  id="projectionYears"
                  name="projectionYears"
                  type="number"
                  min="5"
                  step="1"
                  placeholder="7"
                  value={inputs.projectionYears}
                  onChange={handleChange}
                />
              </div>
            </div>
            <button type="submit" disabled={loading}>
              {loading ? "Fetching market data..." : "Run projection"}
            </button>
            <div className="helper">
              Annual compounding applies across all three investment paths with
              the same reinvestment ratio.
            </div>
          </form>
        </div>

        <div className="panel">
          <h2>Market snapshot</h2>
          <div className="snapshot">
            <div className="snapshot-item">
              <div>
                <div className="tag">Argentine cattle price</div>
                <div>
                  {numberFormatter.format(market.cattlePriceArs || 0)} ARS/kg
                </div>
                <div className="status">
                  {market.cattleStatus === "live" ? "Live" : "Fallback"}
                </div>
              </div>
              <div>
                <div className="tag">Converted USD/kg</div>
                <div>
                  {usdFormatter.format(
                    market.cattlePriceArs && market.usdArsRate
                      ? market.cattlePriceArs / market.usdArsRate
                      : parsedInputs.liveWeightPrice
                  )}
                </div>
                <div className="status">
                  {market.cattlePriceArs && market.usdArsRate
                    ? "ARS price + FX"
                    : "Input price"}
                </div>
              </div>
            </div>
            <div className="snapshot-item">
              <div>
                <div className="tag">S&amp;P 500 total return</div>
                <div>{numberFormatter.format(market.spIndexLevel || 0)}</div>
                <div className="status">
                  {market.spStatus === "live" ? "Live" : "Fallback"}
                </div>
              </div>
              <div>
                <div className="tag">Derived annual return</div>
                <div>{percentFormatter.format(market.spAnnualRate || 0)}</div>
                <div className="status">12-month lookback</div>
              </div>
            </div>
            <div className="snapshot-item">
              <div>
                <div className="tag">BADLAR annual rate</div>
                <div>{percentFormatter.format(market.badlarRate || 0)}</div>
                <div className="status">
                  {market.badlarStatus === "live" ? "Live" : "Fallback"}
                </div>
              </div>
              <div>
                <div className="tag">FX reference (ARS/USD)</div>
                <div>{numberFormatter.format(market.usdArsRate || 0)}</div>
                <div className="status">
                  {market.fxStatus === "live" ? "Live" : "Unavailable"}
                </div>
              </div>
            </div>
            {market.updatedAt && (
              <div className="status">Updated at: {market.updatedAt}</div>
            )}
          </div>
        </div>
      </div>

      {currentSummaries && (
        <>
          <div className="grid grid-3" style={{ marginTop: "24px" }}>
            <SummaryCard title="Cattle reinvestment" summary={currentSummaries.cattle} />
            <SummaryCard title="S&amp;P 500 total return" summary={currentSummaries.sp500} />
            <SummaryCard title="Fixed deposit (BADLAR)" summary={currentSummaries.deposit} />
          </div>

          <div className="grid grid-3" style={{ marginTop: "24px" }}>
            <LineChart
              title="Cattle reinvestment"
              series={projectionData.series.cattle}
              previousSeries={previousProjectionData?.series.cattle}
              seriesKey={`cattle-${chartVersion}`}
            />
            <LineChart
              title="S&amp;P 500 total return"
              series={projectionData.series.sp500}
              previousSeries={previousProjectionData?.series.sp500}
              seriesKey={`sp-${chartVersion}`}
            />
            <LineChart
              title="Fixed deposit (BADLAR)"
              series={projectionData.series.deposit}
              previousSeries={previousProjectionData?.series.deposit}
              seriesKey={`deposit-${chartVersion}`}
            />
          </div>
          <p className="helper" style={{ marginTop: "16px" }}>
            Cattle returns estimate weight gain minus operating costs per cycle and
            apply the reinvestment ratio annually for comparability.
          </p>
        </>
      )}
    </main>
  );
};

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(<App />);
