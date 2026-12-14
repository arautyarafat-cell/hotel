# Redesenho dos Cartões Executivos e Operacionais — Aurelia HMS

Este plano redefine a apresentação dos cartões de indicadores (KPIs) no **Dashboard Principal**, em **Gestão Financeira** e no **Centro de Relatórios**, substituindo as faixas planas e apertadas por cartões individuais elegantes com leitura numérica numa única linha, micro-tendências visuais reais e blocos operacionais perfeitamente equilibrados sem cortes de texto.

## Revisão do Utilizador e Decisões Confirmadas

> [!IMPORTANT]
> As escolhas abaixo foram confirmadas na fase de esclarecimento e guiam integralmente esta atualização visual:

- **Estilo dos Cartões Principais**: Cartões individuais elegantes com contraste limpo e mini-tendência (sparkline SVG alimentada pelos dados reais dos últimos 6 meses).
- **Organização dos 8 Indicadores Operacionais**: Dois blocos lado a lado — **Estado dos Quartos** (Disponíveis, Ocupados, Reservados, Manutenção) e **Movimento & Reservas** (Check-ins Hoje, Check-outs Hoje, Reservas Futuras, Canceladas) — eliminando por completo os títulos cortados (`...`).
- **Abrangência**: Padronização do mesmo sistema visual de cartões no **Dashboard Principal**, em **Gestão Financeira** e no **Centro de Relatórios**.

---

## 1. Visão Geral e Conceito

- **O Que Faz**: Substitui os blocos monolíticos de indicadores por um sistema coeso de cartões estatísticos de alta legibilidade, onde valores elevados em Kwanza (ex.: `24 926 400 AOA`) são exibidos com clareza imediata numa só linha, acompanhados pelo contexto essencial e por uma leitura visual rápida de tendência.
- **Público-Alvo**: Direção Geral, Gerentes Hoteleiros, Receção e Contabilidade que analisam ocupação, faturação, margens e fluxo diário do hotel logo ao abrir o sistema.
- **Valor Principal**: Elimina a aparência genérica e a quebra desajeitada de números longos em duas linhas, entregando uma estética de hotelaria executiva moderna, serena e imediata de ler em ecrãs desktop, tablet e telemóvel.

---

## 2. Experiência do Utilizador e Design Visual

### Fluxos Principais
1. **Leitura Executiva Instantânea (Dashboard)**: Ao entrar no painel, o utilizador visualiza 4 cartões individuais bem espaçados (*Taxa de Ocupação*, *Receita Mensal*, *Lucro Líquido Anual* e *RevPAR / ADR Médio*), cada um com rótulo discreto, valor principal alinhado numa única linha, unidade monetária proporcional e uma mini-curva ou barra de progresso real.
2. **Ação Operacional Direta**: Logo abaixo, dois painéis horizontais lado a lado agrupam o **Estado dos Quartos** (4 métricas com barra proporcional de ocupação do inventário) e o **Movimento & Reservas** (4 métricas de receção e reservas). Clicar em qualquer métrica navega diretamente para o módulo correspondente (Quartos, Receção, Reservas ou Manutenção).
3. **Consistência Financeira e Analítica**: Ao alternar para **Gestão Financeira** ou **Centro de Relatórios**, os totais de receitas, despesas, lucro líquido e contas pendentes apresentam-se na mesma linguagem visual de cartões limpos, facilitando comparações rápidas.

### Identidade Visual e Tema
- **Direção Estética**: Hotelaria executiva minimalista — superfícies bem recortadas, hierarquia tipográfica precisa, sem ornamentos supérfluos, sem pontos decorativos repetitivos em cada métrica e sem rótulos encapsulados em pílulas.
- **Paleta e Contraste (Modo Claro e Modo Escuro)**:
  - *Canvas neutro*: `#F7F7F5` (claro) e `#060B14` (escuro).
  - *Superfícies dos cartões*: `#FFFFFF` com contorno fino `1px` e sombra quase impercetível no modo claro; `#0C1424` com contorno translúcido no modo escuro.
  - *Acentos contidos*: Azul-marinho profundo (`#0A1628`) para curvas/barras principais, dourado champanhe (`#B3883F` / `#D1AC66`) para destaque subtil e indicadores de receita/RevPAR, e verde esmeralda / vermelho carmesim apenas para resultado líquido e alertas reais com texto explícito.
- **Tipografia e Escala Numérica**:
  - Mantém a tipografia clássica já escolhida pelo utilizador (**Inter** para títulos e interface; **Roboto Mono** com `tabular-nums` para valores e datas).
  - **Solução para valores longos em AOA**: Separação visual entre a parte numérica principal (`24 926 400` em tamanho fluido responsivo `text-2xl` / `xl:text-[1.65rem] whitespace-nowrap`) e a sigla da moeda (`AOA` em `text-xs font-medium` mais discreta alinhada à linha de base), garantindo zero quebras de linha mesmo em dezenas de milhões de Kwanzas.
  - Rótulos em caixa mista natural (*Taxa de Ocupação*, *Receita Mensal*) em vez de micro-títulos gritantes em maiúsculas, aumentando a sofisticação editorial.
- **Interação e Movimento**:
  - Resposta suave ao passar o cursor nos blocos interativos (`transition-colors` e destaque fino de contorno em `150ms`), mantendo os números imediatos e estáveis sem animações que atrasem a leitura.

---

## 3. Decisões-Chave de Produto e Compromissos

- **Decisão 1 — Separação entre Valor Numérico e Sigla da Moeda**:
  - *Abordagem Escolhida*: Apresentar o número formatado em destaque e a moeda (`AOA`, `USD`, `EUR`) como sufixo tipográfico menor na mesma linha.
  - *Porquê*: Em Angola os valores mensais e anuais ultrapassam facilmente 7 a 8 dígitos; manter tudo no mesmo tamanho gigante força quebras de linha e destrói o alinhamento horizontal entre cartões.
  - *Alternativas Consideradas*: Abreviar valores para `24,9M AOA` (descartado para preservar precisão contabilística imediata no painel executivo).

- **Decisão 2 — Mini-Tendências Reais em SVG sem Ruído**:
  - *Abordagem Escolhida*: Renderizar micro-sparklines SVG discretas nos cartões do Dashboard calculadas diretamente a partir da série mensal já devolvida pelo servidor (ocupação, receitas, lucro e ritmo de tarifas/reservas), além de uma barra fina segmentada no painel de Estado dos Quartos.
  - *Porquê*: Dá contexto imediato de evolução sem inflacionar a altura dos cartões nem introduzir bibliotecas pesadas ou métricas inventadas.
  - *Alternativas Consideradas*: Ícones grandes em caixas coloridas atrás de cada KPI (descartado por ser o padrão genérico típico de modelos automáticos).

- **Decisão 3 — Dois Painéis Operacionais Agrupados (4 + 4)**:
  - *Abordagem Escolhida*: Dividir a faixa de 8 colunas em dois painéis lado a lado (`grid-cols-1 xl:grid-cols-2`), cada um com título próprio (*Estado dos Quartos* e *Movimento & Reservas*) e uma grelha interna de 4 colunas bem arejadas.
  - *Porquê*: Elimina 100% dos cortes com reticências (`Check-outs H...`, `Reservas Futu...`) e cria agrupamento semântico natural entre inventário físico e fluxo diário de receção.

---

## 4. Arquitetura Técnica e Estratégia de Dados

### Diagrama de Componentes e Fluxo

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    Dados Reais das APIs Existentes                      │
│  /api/dashboard/overview  │  /api/finance/transactions  │  /api/reports │
└──────────────┬───────────────────────────┬──────────────────────┬───────┘
               │                           │                      │
               ▼                           ▼                      ▼
┌─────────────────────────────────────────────────────────────────────────┐
│               Sistema Partilhado de Cartões Estatísticos                │
│  ┌──────────────────────────────┐  ┌─────────────────────────────────┐  │
│  │  Cartão KPI Executivo        │  │  Painel Operacional Agrupado    │  │
│  │  • Título natural + contexto │  │  • Cabeçalho de grupo + barra   │  │
│  │  • Valor numa linha + moeda  │  │  • 4 células clicáveis sem      │  │
│  │  • Micro-sparkline SVG real  │  │    cortes nem pontos soltos     │  │
│  └──────────────────────────────┘  └─────────────────────────────────┘  │
└──────────────┬───────────────────────────┬──────────────────────┬───────┘
               ▼                           ▼                      ▼
┌──────────────────────┐    ┌──────────────────────┐    ┌─────────────────┐
│  Dashboard Principal │    │  Gestão Financeira   │    │   Relatórios    │
│  • 4 KPIs c/ sparkl. │    │  • 5 KPIs líquidos   │    │ • 4 KPIs resumo │
│  • 2 Blocos (4 + 4)  │    │    e pendentes       │    │   do período    │
└──────────────────────┘    └──────────────────────┘    └─────────────────┘
```

### Modelo de Dados e Estado
- Nenhuma alteração é necessária na base de dados nem nos endpoints da API; todos os dados reais continuam a ser obtidos das rotas existentes.
- Um componente reutilizável de cartão métrico formata automaticamente o valor principal e a unidade monetária a partir das definições de moeda ativas (`AOA`, `USD`, `EUR`), aceitando opcionalmente uma série numérica para desenhar a mini-curva de tendência SVG e um rótulo de contexto/margem.

### Mapeamento Interativo
- **Cartões Executivos (Dashboard)**: Exibem valores reais de ocupação, receita mensal (com valor de hoje), lucro líquido anual (com margem percentual calculada sobre receita/despesa) e RevPAR (com ADR médio), cada um com sua mini-tendência SVG dos últimos 6 meses.
- **Painéis Operacionais (Dashboard)**: Cada uma das 8 métricas (*Disponíveis*, *Ocupados*, *Reservados*, *Manutenção*, *Check-ins Hoje*, *Check-outs Hoje*, *Reservas Futuras*, *Canceladas*) mantém o clique direto para navegar ao respetivo módulo operacional, sem truncamento de rótulos.
- **Cartões em Finanças e Relatórios**: Atualizam dinamicamente consoante os filtros de datas e períodos selecionados pelo utilizador, mantendo alinhamento tabular e zero quebras de linha.
