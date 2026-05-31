# LLM Router Desktop App — CLAUDE.md

WinUI 3 desktop application that routes user messages across Claude, OpenAI, and Kimi APIs using a two-phase intelligent routing architecture.

---

## Project Overview

**Type:** WinUI 3 Desktop App (.NET 8)  
**Pattern:** Clean Architecture + MVVM (CommunityToolkit.Mvvm)  
**Purpose:** Smart multi-LLM chat router with streaming, cost tracking, and routing visualization

### Two-Phase Architecture

```
Phase 1 — Router Engine
  User Input → analyze intent → select best model → return routing decision JSON

Phase 2 — Execution Layer
  Routing decision → call selected provider API → stream response → normalize → render
```

---

## Folder / Project Structure

```
LlmRouter/
├── LlmRouter.sln
│
├── src/
│   ├── LlmRouter.UI/                    # WinUI 3 project (.NET 8)
│   │   ├── App.xaml / App.xaml.cs
│   │   ├── MainWindow.xaml / .cs
│   │   ├── Views/
│   │   │   ├── ChatView.xaml / .cs
│   │   │   ├── SettingsView.xaml / .cs
│   │   │   ├── RoutingVisualizationView.xaml / .cs
│   │   │   └── UsageDashboardView.xaml / .cs
│   │   ├── ViewModels/
│   │   │   ├── ChatViewModel.cs
│   │   │   ├── SettingsViewModel.cs
│   │   │   ├── RoutingVisualizationViewModel.cs
│   │   │   └── UsageDashboardViewModel.cs
│   │   ├── Controls/
│   │   │   ├── MessageBubble.xaml / .cs
│   │   │   ├── MarkdownRenderer.xaml / .cs
│   │   │   ├── CodeBlock.xaml / .cs
│   │   │   └── RoutingFlowDiagram.xaml / .cs
│   │   ├── Converters/
│   │   └── Assets/
│   │
│   ├── LlmRouter.Application/           # Use cases / application services
│   │   ├── Interfaces/
│   │   │   ├── IChatService.cs
│   │   │   ├── IRoutingService.cs
│   │   │   └── IUsageTrackingService.cs
│   │   ├── Services/
│   │   │   ├── ChatService.cs
│   │   │   ├── RoutingService.cs
│   │   │   └── UsageTrackingService.cs
│   │   └── DTOs/
│   │       ├── ChatRequest.cs
│   │       ├── ChatResponse.cs
│   │       └── RoutingDecision.cs
│   │
│   ├── LlmRouter.Domain/                # Core domain: routing logic, models, rules
│   │   ├── Models/
│   │   │   ├── ChatMessage.cs
│   │   │   ├── Conversation.cs
│   │   │   ├── LLMProvider.cs (enum)
│   │   │   └── TokenUsage.cs
│   │   ├── Routing/
│   │   │   ├── RouterEngine.cs
│   │   │   ├── RoutingRule.cs
│   │   │   └── RoutingDecision.cs
│   │   └── ValueObjects/
│   │       ├── ModelConfig.cs
│   │       └── CostEstimate.cs
│   │
│   └── LlmRouter.Infrastructure/        # API clients, storage, config
│       ├── Providers/
│       │   ├── ILLMProvider.cs
│       │   ├── OpenAIProvider.cs
│       │   ├── ClaudeProvider.cs
│       │   └── KimiProvider.cs
│       ├── Config/
│       │   ├── ApiKeyStore.cs           # Encrypted local storage
│       │   └── AppSettings.cs
│       ├── Storage/
│       │   └── ConversationRepository.cs
│       └── Http/
│           └── HttpClientConfigurator.cs
│
└── tests/
    ├── LlmRouter.Domain.Tests/
    ├── LlmRouter.Application.Tests/
    └── LlmRouter.Infrastructure.Tests/
```

---

## Core Interfaces

### ILLMProvider (Infrastructure)

```csharp
public interface ILLMProvider
{
    LLMProviderType ProviderType { get; }
    bool IsEnabled { get; }

    Task<LLMResponse> GenerateAsync(LLMRequest request, CancellationToken ct = default);
    IAsyncEnumerable<string> StreamAsync(LLMRequest request, CancellationToken ct = default);
    Task<int> EstimateTokensAsync(string text);
}
```

### LLMRequest / LLMResponse (Domain)

```csharp
public record LLMRequest(
    string SystemPrompt,
    IReadOnlyList<ChatMessage> Messages,
    string Model,
    int MaxTokens = 4096,
    double Temperature = 0.7
);

public record LLMResponse(
    string Content,
    LLMProviderType Provider,
    TokenUsage Usage,
    TimeSpan Latency
);
```

### RoutingDecision (Domain)

```csharp
public record RoutingDecision
{
    public LLMProviderType SelectedProvider { get; init; }
    public string Reason { get; init; } = string.Empty;
    public double Confidence { get; init; }          // 0.0–1.0
    public int EstimatedTokens { get; init; }
    public RoutingStrategy Strategy { get; init; }   // Cost | Speed | Quality | Reasoning
}
```

### IChatService (Application)

```csharp
public interface IChatService
{
    Task<RoutingDecision> RouteAsync(ChatRequest request, CancellationToken ct = default);
    IAsyncEnumerable<string> StreamResponseAsync(ChatRequest request, RoutingDecision decision, CancellationToken ct = default);
    Task<LLMResponse> GetResponseAsync(ChatRequest request, RoutingDecision decision, CancellationToken ct = default);
}
```

---

## Router Engine

The `RouterEngine` lives in `LlmRouter.Domain/Routing/RouterEngine.cs`.

**Input:** user message + conversation context + optional system prompt  
**Output:** `RoutingDecision` JSON-serializable record

### Routing Rules (Priority Order)

| Signal | Route To | Rationale |
|--------|----------|-----------|
| Long reasoning / philosophical / ethical | Claude | Superior reasoning quality |
| Code generation / structured output / tool-use | OpenAI GPT | Best code + JSON reliability |
| Fast summarization / cost-sensitive / translation | Kimi | Speed + cost efficiency |
| Long document context (>32K tokens) | Claude | Largest context window |
| Math / STEM problems | OpenAI GPT | Strong STEM performance |
| Default fallback | Claude | Highest general quality |

### RouterEngine Skeleton

```csharp
public sealed class RouterEngine
{
    private readonly IReadOnlyList<IRoutingRule> _rules;
    private readonly RouterConfig _config;

    public RouterEngine(IReadOnlyList<IRoutingRule> rules, RouterConfig config)
    {
        _rules = rules;
        _config = config;
    }

    public RoutingDecision Route(string userMessage, IReadOnlyList<ChatMessage> context)
    {
        // 1. Score each rule against input
        var scores = _rules
            .Select(r => r.Evaluate(userMessage, context))
            .ToList();

        // 2. Pick highest confidence provider
        var winner = scores.MaxBy(s => s.Confidence)
                     ?? FallbackDecision();

        return winner;
    }

    private static RoutingDecision FallbackDecision() => new()
    {
        SelectedProvider = LLMProviderType.Claude,
        Reason = "Default fallback — highest general quality",
        Confidence = 0.5,
    };
}
```

### IRoutingRule

```csharp
public interface IRoutingRule
{
    RoutingDecision Evaluate(string message, IReadOnlyList<ChatMessage> context);
}
```

Implement concrete rules: `CodeRoutingRule`, `ReasoningRoutingRule`, `LongContextRoutingRule`, `CostRoutingRule`, `SpeedRoutingRule`.

---

## Provider Implementations

### ClaudeProvider

```csharp
public sealed class ClaudeProvider : ILLMProvider
{
    private readonly HttpClient _http;
    private readonly string _apiKey;
    private const string BaseUrl = "https://api.anthropic.com/v1/messages";

    public LLMProviderType ProviderType => LLMProviderType.Claude;

    public async IAsyncEnumerable<string> StreamAsync(
        LLMRequest request,
        [EnumeratorCancellation] CancellationToken ct = default)
    {
        var body = BuildRequestBody(request, stream: true);
        using var response = await _http.PostAsync(BaseUrl, body, ct);
        response.EnsureSuccessStatusCode();

        await foreach (var line in ReadSseAsync(response, ct))
        {
            if (line.StartsWith("data: "))
            {
                var json = line["data: ".Length..];
                if (json == "[DONE]") yield break;
                var token = ParseToken(json);  // extract delta text
                if (token is not null) yield return token;
            }
        }
    }

    // Headers: x-api-key, anthropic-version: 2023-06-01, anthropic-beta: messages-2023-12-15
}
```

### OpenAIProvider

```csharp
public sealed class OpenAIProvider : ILLMProvider
{
    private readonly HttpClient _http;
    private readonly string _apiKey;
    private readonly string _baseUrl;  // supports custom endpoints

    public LLMProviderType ProviderType => LLMProviderType.OpenAI;

    // Uses /v1/chat/completions with stream: true
    // Authorization: Bearer {apiKey}
    // Parses choices[0].delta.content from SSE stream
}
```

### KimiProvider

```csharp
// Kimi (Moonshot AI) exposes an OpenAI-compatible endpoint.
// Base URL: https://api.moonshot.cn/v1
// Reuse OpenAIProvider with custom baseUrl + model names: moonshot-v1-8k, moonshot-v1-32k, moonshot-v1-128k
public sealed class KimiProvider : OpenAIProvider
{
    public KimiProvider(HttpClient http, string apiKey)
        : base(http, apiKey, baseUrl: "https://api.moonshot.cn/v1") { }

    public override LLMProviderType ProviderType => LLMProviderType.Kimi;
}
```

---

## Token & Cost Tracking

### TokenUsage (Domain)

```csharp
public record TokenUsage(
    int InputTokens,
    int OutputTokens,
    LLMProviderType Provider,
    DateTimeOffset Timestamp
)
{
    public int TotalTokens => InputTokens + OutputTokens;
    public decimal EstimatedCostUsd => CostTable.Calculate(Provider, InputTokens, OutputTokens);
}
```

### CostTable (Domain)

```csharp
// Pricing per 1M tokens (update as providers change rates)
public static class CostTable
{
    private static readonly Dictionary<LLMProviderType, (decimal Input, decimal Output)> Rates = new()
    {
        [LLMProviderType.Claude]  = (3.00m,  15.00m),   // claude-3-5-sonnet
        [LLMProviderType.OpenAI]  = (2.50m,  10.00m),   // gpt-4o
        [LLMProviderType.Kimi]    = (0.15m,   0.15m),   // moonshot-v1-8k
    };

    public static decimal Calculate(LLMProviderType p, int input, int output)
    {
        var (inRate, outRate) = Rates[p];
        return (input * inRate + output * outRate) / 1_000_000m;
    }
}
```

### IUsageTrackingService

```csharp
public interface IUsageTrackingService
{
    Task RecordAsync(TokenUsage usage, Guid conversationId);
    Task<UsageSummary> GetConversationSummaryAsync(Guid conversationId);
    Task<UsageSummary> GetGlobalSummaryAsync(DateTimeOffset from, DateTimeOffset to);
}
```

---

## WinUI 3 MVVM Chat Skeleton

### ChatViewModel

```csharp
public sealed partial class ChatViewModel : ObservableObject
{
    private readonly IChatService _chatService;
    private CancellationTokenSource? _cts;

    [ObservableProperty]
    private ObservableCollection<ChatMessageViewModel> _messages = [];

    [ObservableProperty]
    private string _userInput = string.Empty;

    [ObservableProperty]
    private RoutingDecision? _lastRoutingDecision;

    [ObservableProperty]
    private bool _isStreaming;

    [RelayCommand(CanExecute = nameof(CanSend))]
    private async Task SendAsync()
    {
        _cts = new CancellationTokenSource();
        IsStreaming = true;

        var userMsg = new ChatMessageViewModel(Role.User, UserInput);
        Messages.Add(userMsg);
        UserInput = string.Empty;

        var request = BuildRequest();
        LastRoutingDecision = await _chatService.RouteAsync(request, _cts.Token);

        var assistantMsg = new ChatMessageViewModel(Role.Assistant, string.Empty)
        {
            Provider = LastRoutingDecision.SelectedProvider,
        };
        Messages.Add(assistantMsg);

        await foreach (var token in _chatService.StreamResponseAsync(request, LastRoutingDecision, _cts.Token))
        {
            assistantMsg.AppendToken(token);
        }

        IsStreaming = false;
    }

    [RelayCommand]
    private void Cancel() => _cts?.Cancel();

    private bool CanSend() => !IsStreaming && !string.IsNullOrWhiteSpace(UserInput);
}
```

### MessageBubble Control

- User messages: right-aligned, accent color
- Assistant messages: left-aligned, card style with provider badge (Claude / GPT / Kimi icon)
- Code blocks: syntax-highlighted via WebView2 + highlight.js (sandboxed, no external network)
- Markdown rendered inside WebView2 with `marked.js`

---

## Routing Visualization

**Approach:** WebView2 panel rendering an animated SVG/HTML flow diagram.

Steps shown as nodes:
1. User Input
2. Router Engine (with reasoning tooltip in debug mode)
3. Model Selection (highlighted node = winning provider)
4. API Call (latency badge)
5. Response Normalization
6. UI Rendering

In debug mode, show:
- Rule scores per provider
- Confidence values
- Estimated tokens
- Per-step latency in ms

The `RoutingVisualizationViewModel` exposes `RoutingDecision` + `StepLatencies` as observable properties bound to the WebView2 via `PostWebMessageAsJsonAsync`.

---

## Settings Architecture

### Tabs

1. **API Keys** — encrypted storage via `Windows.Security.Credentials.PasswordVault`
2. **Model Config** — default model, max tokens, temperature per provider
3. **Routing Rules** — enable/disable rules, set strategy (Cost / Speed / Quality / Auto)
4. **Debug Options** — show routing reasoning, log requests/responses, token inspector

### ApiKeyStore

```csharp
public sealed class ApiKeyStore
{
    private readonly PasswordVault _vault = new();
    private const string Resource = "LlmRouter";

    public void Save(LLMProviderType provider, string key)
        => _vault.Add(new PasswordCredential(Resource, provider.ToString(), key));

    public string? Get(LLMProviderType provider)
    {
        try { return _vault.Retrieve(Resource, provider.ToString()).Password; }
        catch { return null; }
    }
}
```

---

## Tech Stack

| Concern | Library |
|---------|---------|
| UI Framework | WinUI 3 (.NET 8) |
| MVVM | CommunityToolkit.Mvvm |
| HTTP | HttpClientFactory + named clients per provider |
| JSON | System.Text.Json (source generation) |
| Markdown/Code rendering | WebView2 + marked.js + highlight.js (local bundle) |
| Routing visualization | WebView2 SVG/HTML |
| Credential storage | Windows.Security.Credentials.PasswordVault |
| Streaming | IAsyncEnumerable<string> over SSE |
| Charts (usage dashboard) | WinUI Community Toolkit Charts or WebView2 + Chart.js |
| DI Container | Microsoft.Extensions.DependencyInjection |
| Logging | Microsoft.Extensions.Logging + Serilog (file sink) |

---

## Dependency Injection Setup (App.xaml.cs)

```csharp
private IServiceProvider ConfigureServices()
{
    var services = new ServiceCollection();

    // Infrastructure
    services.AddHttpClient<OpenAIProvider>();
    services.AddHttpClient<ClaudeProvider>();
    services.AddHttpClient<KimiProvider>();
    services.AddSingleton<ApiKeyStore>();
    services.AddSingleton<ILLMProvider, OpenAIProvider>();
    services.AddSingleton<ILLMProvider, ClaudeProvider>();
    services.AddSingleton<ILLMProvider, KimiProvider>();

    // Domain
    services.AddSingleton<RouterEngine>();
    services.AddSingleton<IRoutingRule, CodeRoutingRule>();
    services.AddSingleton<IRoutingRule, ReasoningRoutingRule>();
    services.AddSingleton<IRoutingRule, LongContextRoutingRule>();
    services.AddSingleton<IRoutingRule, CostRoutingRule>();

    // Application
    services.AddSingleton<IChatService, ChatService>();
    services.AddSingleton<IUsageTrackingService, UsageTrackingService>();

    // ViewModels
    services.AddTransient<ChatViewModel>();
    services.AddTransient<SettingsViewModel>();
    services.AddTransient<RoutingVisualizationViewModel>();
    services.AddTransient<UsageDashboardViewModel>();

    return services.BuildServiceProvider();
}
```

---

## Key Implementation Rules

- **Streaming is mandatory.** All provider responses must use `IAsyncEnumerable<string>` SSE parsing. Never buffer full response.
- **Cancellation everywhere.** Every async method accepts and propagates `CancellationToken`. The UI Cancel button wires `CancellationTokenSource.Cancel()`.
- **No provider coupling in UI.** ViewModels only know `IChatService` and `IRoutingService`. Provider names appear only as enum display strings.
- **Router is deterministic.** Given same input + same config, router must return same decision. No randomness unless explicitly configured.
- **Pluggable providers.** Adding a new model = implement `ILLMProvider` + register in DI. No other changes required.
- **API keys never in source.** Keys stored exclusively in `PasswordVault`. Never logged.
- **WebView2 sandbox.** Markdown/code rendering WebView2 must block all external navigation and network. Use `CoreWebView2.Settings.AreDefaultScriptDialogsEnabled = false`.
- **Conversation context window.** Trim conversation history to stay within each provider's token limit before sending. Use sliding window by token count.
- **Multi-turn context memory.** `Conversation` entity tracks full history. Each request sends last N messages fitting within token budget.
- **Model switching mid-chat.** Supported by re-routing each message independently. Conversation history normalized before sending to any provider.

---

## Build & Run

```powershell
# Restore + build
dotnet restore LlmRouter.sln
dotnet build LlmRouter.sln -c Release

# Run desktop app
dotnet run --project src/LlmRouter.UI/LlmRouter.UI.csproj

# Run tests
dotnet test LlmRouter.sln
```

**Requirements:**
- Windows 10 1809+ (Windows App SDK requirement)
- .NET 8 SDK
- Visual Studio 2022 17.8+ or later with "Windows application development" workload
- WebView2 Runtime (ships with Windows 11, installer available for Windows 10)

---

## Extensibility Checklist

When adding a new LLM provider:
1. Add value to `LLMProviderType` enum (Domain)
2. Implement `ILLMProvider` in `LlmRouter.Infrastructure/Providers/`
3. Add cost row to `CostTable.Rates`
4. Register in DI in `App.xaml.cs`
5. Add API key entry in `SettingsView` API Keys tab
6. Optionally add routing rules in `LlmRouter.Domain/Routing/`

When adding a routing rule:
1. Implement `IRoutingRule` in `LlmRouter.Domain/Routing/`
2. Register in DI — automatically picked up by `RouterEngine`
