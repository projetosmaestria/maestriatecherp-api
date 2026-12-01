# Caixa (104) — CNAB 240 de cobrança SIGCB: remessa e retorno

Levantamento para o gerador de remessa e o leitor de retorno da cobrança registrada da Caixa Econômica Federal
(SIGCB), feito em 30/11/2026. Posições sempre **1-based e inclusivas** (como nos manuais); toda tabela foi
somada e fecha em 240.

---

## 1. Fontes

| # | Fonte | Versão / data | Observação |
|---|---|---|---|
| 1 | **Manual oficial da Caixa** "Leiaute de Arquivo Eletrônico Padrão CNAB 240 — Cobrança Bancária CAIXA — SIGCB" (79 páginas) | **ABRIL/2017** (último item do "Controle de alterações": notas C044 e C096) | O link oficial `caixa.gov.br/Downloads/cobranca-caixa/Manual_de_Leiaute_de_Arquivo_Eletronico_CNAB_240.pdf` bloqueia acesso automatizado (redirecionamento em laço). Cópia íntegra obtida em `https://afsys.com.br/download/sigcb_layout_240.pdf` e guardada ao lado deste arquivo: [caixa_cobranca_sigcb_cnab240_2017-04.pdf](caixa_cobranca_sigcb_cnab240_2017-04.pdf). **É a base deste documento.** |
| 2 | Mesmo manual, edição antiga | "67.118 v006 micro", **SETEMBRO/2007** | `http://www.cybersulinformatica.com.br/download/Bancos/CEF/LEIAUTE_CNAB_240_SIGCB_COBRANCA_CAIXA.pdf`. Usado só para explicar diferenças do ACBr (que segue esta edição). |
| 3 | **ACBr** — `Fontes/ACBrBoleto/ACBrBancoCaixa.pas` (classe `TACBrCaixaEconomica`) | espelho GitHub `frones/ACBr`, ramo master, último commit do arquivo **95b644f216adf328398b3cb09d3229bcd9714596** (01/08/2025) | Funções `GerarRegistroHeader240`, `GerarRegistroTransacao240`, `GerarRegistroTrailler240`, `LerRetorno240`, `MontarCodigoBarras`, `CalcularDigitoVerificador`, `CalcularDVCedente`, tabelas de ocorrência/motivo. `ACBrBancoCaixaSICOB.pas` é o padrão antigo SICOB (nosso número de 10/16 posições) e **não** se aplica ao SIGCB. |
| 4 | **laravel-boleto** (`eduardokum/laravel-boleto`, HEAD 50024ae7) — `src/Cnab/Remessa/Cnab240/Banco/Caixa.php`, `src/Cnab/Retorno/Cnab240/Banco/Caixa.php`, `src/Boleto/Banco/Caixa.php` | master em 30/11/2026 | Só para confirmar divergências; é a única fonte encontrada para o **código do beneficiário de 7 dígitos** (versões 107/067). |
| 5 | Wiki CIGAM — "FEBRABAN de um Boleto da Caixa ... (SIGCB)" | — | Exemplo real de código de barras usado para validar os cálculos de DV da seção 5 (todos conferem). |

O guia "Padronização para emissão com código de barras e QR Code — OUT/2022"
(`caixa.gov.br/Downloads/cobranca-caixa/ESP_COD_BARRAS_SIGCB_COBRANCA_CAIXA.pdf`) existe mas também não abre
fora do navegador; a composição do campo livre abaixo foi conferida pelo ACBr, pelo laravel-boleto e pelo
exemplo da CIGAM (DVs recalculados e iguais).

---

## 2. Regras gerais do arquivo (manual 2017, itens 1.6, 3.2 e notas G)

- Texto, **240 posições por linha**, um registro por linha, sem compactação. Codificação **ANSI**.
  O manual não fixa o terminador; ACBr grava **CRLF** (`#13#10`) — usar CRLF e aceitar LF/CRLF na leitura.
- Extensão da remessa: **`.rem` ou `.txt`**. Via EDI/EDI WEB/Internet Banking/Conectividade, **qualquer nome** é
  aceito; via conexão direta (Connect) o nome é combinado com a área gestora. Retorno: texto 240, ANSI.
- Numérico (`9`): à direita, zeros à esquerda, sem máscara; não usado = zeros.
  Alfanumérico (`X`): à esquerda, brancos à direita; não usado = brancos; **maiúsculas, sem acento, sem "ç",
  sem caracteres especiais**.
- Valores com 2 decimais implícitas (530,44 → `000000000053044`); **taxas/percentuais também com 2 decimais**
  (exceção: Y-53, percentual com 5 decimais).
- Estrutura: Header de arquivo (0) → por lote: Header de lote (1), detalhes (3), Trailer de lote (5) → Trailer
  de arquivo (9). Lote `0001` no primeiro lote, +1 nos seguintes; header de arquivo `0000`, trailer `9999`.
- Detalhe por título na remessa: **P obrigatório**; **Q obrigatório só no movimento 01** (opcional nas instruções);
  R opcional (desconto 2/3, multa, mensagens 3/4); S só com mensagens livres; Y opcionais (Y-04 e-mail/SMS,
  Y-08 serviços/carnê, Y-50 rateio, Y-53 pagamento parcial). Retorno: **T e U obrigatórios**, W/Y opcionais.
- O grupo de segmentos de um título é amarrado por **código de movimento** (16-17) e **nº sequencial do
  registro no lote** (9-13), que começa em 1 a cada lote e soma 1 a cada segmento (máx. 99.999 por lote).
- O arquivo inteiro é rejeitado por erro em header/trailer de arquivo ou lote e, nos detalhes, nos campos de
  controle (banco, lote, registro, nº sequencial, segmento, código de movimento).
- Remessa recebida até **18h** é processada no mesmo dia. Pode haver várias por dia, mas **número de remessa
  sempre crescente**: remessa com número menor/igual ao último processado é rejeitada (motivos 87/88).

### NSA / número da remessa

- Header de arquivo 158-163 `9(006)` (NSA, nota G018) e Header de lote 184-191 `9(008)` (nota G079: "preencher com
  a mesma numeração sequencial do campo 19.0"), **anterior + 1**. Guardar o último NSA por convênio
  (beneficiário) no banco de dados; nunca reaproveitar.

### Homologação (item 1.7 e notas G021/G022)

- O convênio nasce em **"teste/simulado"**. Enquanto estiver em teste, o header de arquivo 192-211 **tem** de trazer
  uma destas literais: `REMESSA-TESTE`, `REMESSA TESTE`, `REM.TST` ou `TESTE` (sem ela: motivo 82; com ela em
  produção: motivo 81). Em produção: brancos ou qualquer outro texto (ACBr usa `REMESSA-PRODUCAO`).
- Etapa 1: arquivo com **entradas** (movimento 01) → retorno com confirmações/erros. Etapa 2: demais
  instruções (baixa, alterações...). Sem inconsistências, o cliente pede ao **Suporte Tecnológico** (ou agência)
  a mudança de TESTE para PRODUÇÃO — **irreversível**.
- No retorno a Caixa devolve `RETORNO-TESTE` / `RETORNO-PRODUCAO` (nota G021; ver dúvida na seção 6).
- Boleto impresso por **aplicativo próprio** exige enviar **amostras** à Caixa para validação antes da emissão
  (aviso na página 2 do manual).
- Pré-crítica (opcional): retorno em até 15 min com segmento W (erros), header com versão 050/030 e literais
  `REMESSA PROCESSADA`, `REMESSA PROCESSADA P`, `REMESSA REJEITADA`.

---

## 3. REMESSA

Legenda da coluna "Origem": **Conv.** = cadastro do convênio de cobrança (agência, DV, código do beneficiário,
CNPJ, nome, versão do layout, ambiente teste/produção); **Ctrl** = contador do gerador; **Tít.** = título
(conta a receber); **Pag.** = cadastro do cliente pagador; **Fixo** = constante.

### 3.1 Header de arquivo — tipo 0

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | 9 | `104` | Fixo |
| 4 | 7 | 4 | 9 | `0000` | Fixo |
| 8 | 8 | 1 | 9 | `0` | Fixo |
| 9 | 17 | 9 | X | brancos | Fixo |
| 18 | 18 | 1 | 9 | tipo de inscrição do beneficiário: `1` CPF, `2` CNPJ | Conv. |
| 19 | 32 | 14 | 9 | CPF/CNPJ do beneficiário | Conv. |
| 33 | 52 | 20 | 9 | zeros (uso Caixa) | Fixo |
| 53 | 57 | 5 | 9 | agência mantenedora (5 dígitos, "com um zero à esquerda") | Conv. |
| 58 | 58 | 1 | X | DV da agência (informado pela Caixa, módulo 11) | Conv. |
| 59 | 64 | 6 | 9 | **código do beneficiário (6)** — nota G007 | Conv. |
| 65 | 71 | 7 | 9 | zeros (uso Caixa) | Fixo |
| 72 | 72 | 1 | 9 | zero (uso Caixa) | Fixo |
| 73 | 102 | 30 | X | nome da empresa | Conv. |
| 103 | 132 | 30 | X | nome do banco: `CAIXA ECONOMICA FEDERAL` (aceita também `C ECON FEDERAL`, `CAIXA`, `CEF` ou brancos) | Fixo |
| 133 | 142 | 10 | X | brancos | Fixo |
| 143 | 143 | 1 | 9 | `1` (remessa) | Fixo |
| 144 | 151 | 8 | 9 | data de geração DDMMAAAA | Ctrl |
| 152 | 157 | 6 | 9 | hora de geração HHMMSS | Ctrl |
| 158 | 163 | 6 | 9 | **NSA** (sequencial, anterior + 1) | Ctrl |
| 164 | 166 | 3 | 9 | **versão do layout do arquivo: `101`** (manual 2017) — ver 3.8 | Conv. |
| 167 | 171 | 5 | 9 | zeros (densidade) | Fixo |
| 172 | 191 | 20 | X | brancos (uso Caixa) | Fixo |
| 192 | 211 | 20 | X | **situação do arquivo**: `REMESSA-TESTE` em homologação; brancos/`REMESSA-PRODUCAO` em produção | Conv. |
| 212 | 215 | 4 | X | brancos (versão do aplicativo Caixa) | Fixo |
| 216 | 240 | 25 | X | brancos | Fixo |

**Código de 7 dígitos (layout 107, só laravel-boleto):** 59-65 código (7) e 66-72 zeros. O ACBr grava
`PadRight(codigo, 7, '0')` em 59-65 e zeros em 66-72 — para código de 6 dígitos o resultado é idêntico ao manual
(código + `0`).

### 3.2 Header de lote — tipo 1

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | 9 | `104` | Fixo |
| 4 | 7 | 4 | 9 | lote (`0001`, `0002`...) | Ctrl |
| 8 | 8 | 1 | 9 | `1` | Fixo |
| 9 | 9 | 1 | X | `R` (remessa) | Fixo |
| 10 | 11 | 2 | 9 | tipo de serviço `01` (cobrança registrada); `03` desconto, `04` caução | Fixo |
| 12 | 13 | 2 | 9 | zeros | Fixo |
| 14 | 16 | 3 | 9 | **versão do layout do lote: `060`** (manual 2017) | Conv. |
| 17 | 17 | 1 | X | branco | Fixo |
| 18 | 18 | 1 | 9 | tipo de inscrição do beneficiário `1`/`2` | Conv. |
| 19 | 33 | 15 | 9 | CPF/CNPJ do beneficiário (15, zeros à esquerda) | Conv. |
| 34 | 39 | 6 | 9 | **código do beneficiário (6)** | Conv. |
| 40 | 53 | 14 | 9 | zeros (uso Caixa) | Fixo |
| 54 | 58 | 5 | 9 | agência mantenedora | Conv. |
| 59 | 59 | 1 | X | DV da agência | Conv. |
| 60 | 65 | 6 | 9 | **código do convênio no banco = mesmo código do beneficiário** | Conv. |
| 66 | 72 | 7 | 9 | código do modelo de boleto personalizado; zeros se não houver | Conv. |
| 73 | 73 | 1 | 9 | `0` | Fixo |
| 74 | 103 | 30 | X | nome da empresa | Conv. |
| 104 | 143 | 40 | X | mensagem 1 (impressa em todos os boletos do lote; só movimento 01) | Conv./brancos |
| 144 | 183 | 40 | X | mensagem 2 | Conv./brancos |
| 184 | 191 | 8 | 9 | número da remessa = mesmo NSA do header de arquivo | Ctrl |
| 192 | 199 | 8 | 9 | data de gravação DDMMAAAA | Ctrl |
| 200 | 207 | 8 | 9 | zeros (data do crédito — só no retorno) | Fixo |
| 208 | 240 | 33 | X | brancos | Fixo |

**7 dígitos (laravel-boleto, versão `067`):** 34-40 código (7), 41-53 zeros, 60-65 **zeros**.

### 3.3 Segmento P — dados do título (obrigatório)

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | 9 | `104` | Fixo |
| 4 | 7 | 4 | 9 | lote | Ctrl |
| 8 | 8 | 1 | 9 | `3` | Fixo |
| 9 | 13 | 5 | 9 | nº sequencial do registro no lote | Ctrl |
| 14 | 14 | 1 | X | `P` | Fixo |
| 15 | 15 | 1 | X | branco | Fixo |
| 16 | 17 | 2 | 9 | **código de movimento remessa** (tabela 3.9) | Tít. |
| 18 | 22 | 5 | 9 | agência mantenedora | Conv. |
| 23 | 23 | 1 | X | DV da agência | Conv. |
| 24 | 29 | 6 | 9 | **código do beneficiário (6)** | Conv. |
| 30 | 37 | 8 | 9 | zeros (uso Caixa) | Fixo |
| 38 | 39 | 2 | 9 | zeros | Fixo |
| 40 | 40 | 1 | 9 | modalidade SINCO: **`0`** para nosso número de 17 posições (só `9` para o legado SINCO de 18 posições, convênios 000001-060000) | Fixo |
| 41 | 42 | 2 | 9 | **modalidade da carteira SIGCB**: `14` registrada/emissão beneficiário (nosso caso); `11` registrada/emissão Caixa; `21`/`24` sem registro (só para registrar boleto sem registro já entregue) | Conv./Tít. |
| 43 | 57 | 15 | 9 | **nosso número — 15 dígitos livres, SEM DV** | Tít. |
| 58 | 58 | 1 | 9 | código da carteira `1` (cobrança simples) | Fixo |
| 59 | 59 | 1 | 9 | forma de cadastramento `1` (com registro) | Fixo |
| 60 | 60 | 1 | X | tipo de documento `2` (escritural) | Fixo |
| 61 | 61 | 1 | 9 | **identificação da emissão**: `1` banco emite, `2` cliente emite (`4`/`5` só com movimento 31) | Conv. |
| 62 | 62 | 1 | X | **identificação da entrega**: `0` postagem pelo beneficiário, `1` postagem pela Caixa, `2` agência Caixa, `3` e-mail, `4` SMS (2-4 só com emissão = 1) | Conv. |
| 63 | 73 | 11 | X | **número do documento (seu número)** — obrigatório | Tít. |
| 74 | 77 | 4 | X | brancos | Fixo |
| 78 | 85 | 8 | 9 | vencimento DDMMAAAA | Tít. |
| 86 | 100 | 15 | 9 | valor nominal (2 decimais) | Tít. |
| 101 | 105 | 5 | 9 | zeros (agência cobradora: a Caixa define pelo CEP) | Fixo |
| 106 | 106 | 1 | X | `0` | Fixo |
| 107 | 108 | 2 | 9 | **espécie** (tabela 3.10; padrão `02` DM ou `04` DS) | Tít. |
| 109 | 109 | 1 | X | **aceite**: `A` (ou `S`) aceito; `N` não aceito | Tít./Conv. |
| 110 | 117 | 8 | 9 | data de emissão DDMMAAAA | Tít. |
| 118 | 118 | 1 | 9 | **código de juros**: `1` valor por dia, `2` taxa mensal, `3` isento | Conv./Tít. |
| 119 | 126 | 8 | 9 | **data dos juros** (deve ser > vencimento; inválida/zeros → vencimento + 1) | Tít. |
| 127 | 141 | 15 | 9 | **juros**: valor/dia (código 1) ou taxa mensal % (código 2), 2 decimais; zeros → isento | Tít. |
| 142 | 142 | 1 | 9 | **código do desconto 1**: `0` sem, `1` valor fixo até a data, `2` percentual até a data | Tít. |
| 143 | 150 | 8 | 9 | data limite do desconto 1 (obrigatória com 1/2; > vencimento vira vencimento) | Tít. |
| 151 | 165 | 15 | 9 | valor/percentual do desconto 1 | Tít. |
| 166 | 180 | 15 | 9 | valor do IOF (só prêmio de seguro; senão zeros) | Fixo |
| 181 | 195 | 15 | 9 | valor do abatimento | Tít. |
| 196 | 220 | 25 | X | **identificação do título na empresa (uso da empresa)** — manual: "preencher igual ao 19.3P (seu número)"; volta no retorno T 106-130 | Tít. |
| 221 | 221 | 1 | 9 | **código para protesto**: `1` protestar, `3` não protestar, `9` cancelar protesto automático (só movimento 31) | Tít./Conv. |
| 222 | 223 | 2 | 9 | dias para protesto: 02-90 (02-05 úteis, acima corridos); <02 vira 02, >90 vira 90 | Tít./Conv. |
| 224 | 224 | 1 | 9 | **código para baixa/devolução**: `1` baixar/devolver, `2` não baixar (só aceito com protesto = 1) | Conv. |
| 225 | 227 | 3 | X | **dias para baixa/devolução**: 001-999 corridos; `000`/"00" → D+1; brancos → D+5 | Conv. |
| 228 | 229 | 2 | 9 | moeda `09` | Fixo |
| 230 | 239 | 10 | 9 | zeros | Fixo |
| 240 | 240 | 1 | X | **autorização de pagamento parcial** (C092): `1` não autoriza, `2` autoriza (com Y-53) | Fixo `1` |

Observação do manual: o prazo de baixa/devolução não pode ser menor que o prazo de protesto quando houver protesto;
se protesto = 1 e baixa = 1, vale o protesto. Protesto exige endereço, CEP, cidade e UF do pagador no Q.

**7 dígitos (laravel-boleto):** 24-30 código (7) e 31-37 zeros. ACBr grava 24-30 `PadRight(codigo,7,'0')` +
31-40 zeros + 41-42 modalidade + 43-57 nosso número — idêntico ao manual para código de 6 dígitos
(a posição 40 fica `0`).

### 3.4 Segmento Q — pagador e sacador/avalista (obrigatório no movimento 01)

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | 9 | `104` | Fixo |
| 4 | 7 | 4 | 9 | lote | Ctrl |
| 8 | 8 | 1 | 9 | `3` | Fixo |
| 9 | 13 | 5 | 9 | nº sequencial no lote | Ctrl |
| 14 | 14 | 1 | X | `Q` | Fixo |
| 15 | 15 | 1 | X | branco | Fixo |
| 16 | 17 | 2 | 9 | código de movimento (o mesmo do P) | Tít. |
| 18 | 18 | 1 | 9 | tipo de inscrição do pagador `1` CPF / `2` CNPJ | Pag. |
| 19 | 33 | 15 | 9 | CPF/CNPJ do pagador | Pag. |
| 34 | 73 | 40 | X | nome do pagador | Pag. |
| 74 | 113 | 40 | X | endereço (logradouro, número, complemento) | Pag. |
| 114 | 128 | 15 | X | bairro | Pag. |
| 129 | 133 | 5 | 9 | CEP (5 primeiros) | Pag. |
| 134 | 136 | 3 | 9 | sufixo do CEP | Pag. |
| 137 | 151 | 15 | X | cidade | Pag. |
| 152 | 153 | 2 | X | UF | Pag. |
| 154 | 154 | 1 | 9 | tipo de inscrição do sacador/avalista (`1`/`2`; `0` se não houver) | Tít. |
| 155 | 169 | 15 | 9 | CPF/CNPJ do sacador/avalista (zeros se não houver) | Tít. |
| 170 | 209 | 40 | X | nome do sacador/avalista | Tít. |
| 210 | 212 | 3 | 9 | zeros (banco correspondente) | Fixo |
| 213 | 232 | 20 | X | brancos (nosso número no correspondente) | Fixo |
| 233 | 240 | 8 | X | brancos | Fixo |

Endereço/bairro/CEP/cidade/UF: opcionais quando emissão e entrega são do beneficiário; **obrigatórios** se a Caixa
emite/entrega **ou se há protesto**. (Variante do Q para movimentos 36/37/38 — banco de pagadores — não usada.)

### 3.5 Segmento R — descontos 2/3, multa e mensagens (opcional)

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | 9 | `104` | Fixo |
| 4 | 7 | 4 | 9 | lote | Ctrl |
| 8 | 8 | 1 | 9 | `3` | Fixo |
| 9 | 13 | 5 | 9 | nº sequencial no lote | Ctrl |
| 14 | 14 | 1 | X | `R` | Fixo |
| 15 | 15 | 1 | X | branco | Fixo |
| 16 | 17 | 2 | 9 | código de movimento | Tít. |
| 18 | 18 | 1 | 9 | código do desconto 2 (`0`/`1`/`2`) | Tít. |
| 19 | 26 | 8 | 9 | data do desconto 2 | Tít. |
| 27 | 41 | 15 | 9 | valor/percentual do desconto 2 | Tít. |
| 42 | 42 | 1 | 9 | código do desconto 3 | Tít. |
| 43 | 50 | 8 | 9 | data do desconto 3 | Tít. |
| 51 | 65 | 15 | 9 | valor/percentual do desconto 3 | Tít. |
| 66 | 66 | 1 | X | **código da multa**: `0` sem, `1` valor fixo, `2` percentual (branco = sem) | Tít./Conv. |
| 67 | 74 | 8 | 9 | **data da multa** DDMMAAAA (ausente = vencimento; anterior ao vencimento = D+1) | Tít. |
| 75 | 89 | 15 | 9 | **valor/percentual da multa** (2 decimais; zeros = sem multa) | Tít. |
| 90 | 99 | 10 | X | brancos (informação ao pagador — não usado pela Caixa) | Fixo |
| 100 | 139 | 40 | X | mensagem 3 (ficha de compensação e recibo; prevalece sobre 1/2) | Tít. |
| 140 | 179 | 40 | X | mensagem 4 | Tít. |
| 180 | 229 | 50 | X | brancos (uso Caixa no manual 2017; era **e-mail do pagador** no manual 2007) | Fixo |
| 230 | 240 | 11 | X | brancos | Fixo |

Descontos 2 e 3 devem estar em ordem (datas crescentes, valores/percentuais decrescentes — motivos VX/VY/VZ/AD).
E-mail/SMS do pagador no manual 2017: **segmento Y-04** (18-19 `04`, 20-69 e-mail X(50), 70-71 DDD, 72-80
celular, 81-240 brancos).

### 3.6 Trailer de lote — tipo 5

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | 9 | `104` | Fixo |
| 4 | 7 | 4 | 9 | lote | Ctrl |
| 8 | 8 | 1 | 9 | `5` | Fixo |
| 9 | 17 | 9 | X | brancos | Fixo |
| 18 | 23 | 6 | 9 | **quantidade de registros no lote** = registros tipo 1 + 3 + 5 (header e trailer do lote incluídos) | Ctrl |
| 24 | 29 | 6 | 9 | quantidade de títulos em cobrança simples | Ctrl |
| 30 | 46 | 17 | 9 | valor total dos títulos em cobrança simples (2 decimais) | Ctrl |
| 47 | 52 | 6 | 9 | zeros (caucionada) | Fixo |
| 53 | 69 | 17 | 9 | zeros | Fixo |
| 70 | 75 | 6 | 9 | zeros (descontada) | Fixo |
| 76 | 92 | 17 | 9 | zeros | Fixo |
| 93 | 123 | 31 | X | brancos | Fixo |
| 124 | 240 | 117 | X | brancos | Fixo |

A nota C070/C071 diz que as totalizações "só serão utilizadas para informação do arquivo retorno"; ACBr e
laravel-boleto preenchem 24-46 na remessa — preencher (quantidade e soma dos títulos do lote).

### 3.7 Trailer de arquivo — tipo 9

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | 9 | `104` | Fixo |
| 4 | 7 | 4 | 9 | `9999` | Fixo |
| 8 | 8 | 1 | 9 | `9` | Fixo |
| 9 | 17 | 9 | X | brancos | Fixo |
| 18 | 23 | 6 | 9 | quantidade de lotes (registros tipo 1) | Ctrl |
| 24 | 29 | 6 | 9 | quantidade de registros do arquivo (tipos 0+1+3+5+9) | Ctrl |
| 30 | 35 | 6 | X | brancos | Fixo |
| 36 | 240 | 205 | X | brancos (o manual imprime "X(105)", erro de digitação: 36-240 = 205) | Fixo |

### 3.8 Versão do layout e código do beneficiário (6 ou 7 dígitos)

| Situação | Header arquivo 164-166 | Header lote 14-16 | Fonte |
|---|---|---|---|
| Manual 2017 (código de 6 dígitos) | **`101`** | **`060`** | manual oficial abr/2017; laravel-boleto |
| Manual 2007 / padrão do ACBr | `050` | `030` | manual set/2007; `fpLayoutVersaoArquivo := 50`, `fpLayoutVersaoLote := 30` |
| Código do beneficiário de 7 dígitos | `107` | `067` | laravel-boleto (código > 1.100.000) e ACBr (`DefineCodigoCedente` usa 7 dígitos se versão 107/067); **não está no manual 2017** |
| Pré-crítica (retorno opcional) | `050` | `030` | manual 2017 |
| Retorno | `040` | `030` | manual 2017 |

Onde o código do beneficiário aparece na remessa: header de arquivo 59-64; header de lote 34-39 **e** 60-65;
segmento P 24-29. O código **não contém a conta corrente** (a Caixa não usa a conta no SIGCB). Na impressão do
boleto o campo "Agência/Código do beneficiário" é `AAAA/CCCCCC-D` (agência de 4 dígitos sem DV, código e DV
módulo 11 do código).

### 3.9 Códigos de movimento da remessa (nota C004)

| Cód. | Descrição | Uso previsto no ERP |
|---|---|---|
| 01 | Entrada de título | registrar (P+Q[+R][+Y-04]) |
| 02 | Pedido de baixa | cancelar/baixar |
| 04 | Concessão de abatimento | |
| 05 | Cancelamento de abatimento | |
| 06 | Alteração de vencimento | prorrogar (P com novo vencimento) |
| 07 | Concessão de desconto | |
| 08 | Cancelamento de desconto | |
| 09 | Protestar (transferir de devolução para protesto) | |
| 10 | Sustar protesto e baixar título | |
| 11 | Sustar protesto e manter em carteira | |
| 12 | Alteração de juros de mora | |
| 13 | Dispensar cobrança de juros de mora | |
| 14 | Alteração de valor/percentual de multa | |
| 15 | Dispensar cobrança de multa | |
| 16 | Alteração do valor de desconto | |
| 17 | Não conceder desconto | |
| 18 | Alteração do valor de abatimento | |
| 31 | Alteração de outros dados (espécie, aceite, emissão, juros, desconto, IOF, abatimento, protesto, devolução, pagador, avalista, multa, mensagens) | |
| 33 / 34 | Alteração / cancelamento do rateio de crédito | — |
| 36 / 37 / 38 | Inclusão / alteração / exclusão no banco de pagadores | — |
| 40 | Serviços (Y-08) | — |
| 47 | Alteração do valor nominal do título | |
| 48 | Alteração valor/percentual mínimo/máximo (pagamento parcial) | — |

Não alteráveis: nosso número, CPF/CNPJ do pagador, moeda, data de emissão, código de barras/linha digitável etc.
Mensagens do beneficiário **não ficam guardadas na Caixa**: em qualquer alteração que reimprima o boleto, enviar
todas de novo.

### 3.10 Espécie do título (nota C015)

01 CH, 02 DM, 03 DMI, 04 DS, 05 DSI, 06 DR, 07 LC, 08 NCC, 09 NCE, 10 NCI, 11 NCR, 12 NP, 13 NPR, 14 TM,
15 TS, 16 NS, 17 RC, 18 FAT, 19 ND, 20 AP, 21 ME, 22 PC, 23 NF, 24 DD, 25 CPR, **31 CC (cartão), 32 BP (boleto
proposta)**, 99 OU (outros). ACBr só mapeia até 25 e manda 99 para o resto.

---

## 4. RETORNO (manual 2017, item 3.7)

### 4.1 Header de arquivo — tipo 0

| De | Até | Tam | Tipo | Conteúdo |
|---|---|---|---|---|
| 1 | 3 | 3 | 9 | `104` |
| 4 | 7 | 4 | 9 | `0000` |
| 8 | 8 | 1 | 9 | `0` |
| 9 | 17 | 9 | X | brancos |
| 18 | 18 | 1 | 9 | tipo de inscrição do beneficiário |
| 19 | 32 | 14 | 9 | CPF/CNPJ do beneficiário |
| 33 | 52 | 20 | 9 | zeros |
| 53 | 57 | 5 | 9 | agência |
| 58 | 58 | 1 | X | DV da agência |
| 59 | 64 | 6 | 9 | **código do beneficiário** |
| 65 | 71 | 7 | 9 | zeros |
| 72 | 72 | 1 | 9 | zero |
| 73 | 102 | 30 | X | nome da empresa |
| 103 | 132 | 30 | X | `C ECON FEDERAL` |
| 133 | 142 | 10 | X | brancos |
| 143 | 143 | 1 | 9 | `2` (retorno; `3`/`4`/`5` = pré-crítica processada/parcial/rejeitada) |
| 144 | 151 | 8 | 9 | data de geração DDMMAAAA |
| 152 | 157 | 6 | 9 | hora HHMMSS |
| 158 | 163 | 6 | 9 | NSA do retorno (controle da Caixa — não é o NSA da remessa) |
| 164 | 166 | 3 | 9 | `040` |
| 167 | 171 | 5 | 9 | zeros |
| 172 | 191 | 20 | X | uso do banco |
| 192 | 211 | 20 | X | situação: `RETORNO-TESTE` / `RETORNO-PRODUCAO` (notas G021/G022) |
| 212 | 215 | 4 | X | versão do aplicativo Caixa |
| 216 | 225 | 10 | X | brancos |
| 226 | 228 | 3 | X | zeros |
| 229 | 240 | 12 | X | brancos |

### 4.2 Header de lote — tipo 1

| De | Até | Tam | Tipo | Conteúdo |
|---|---|---|---|---|
| 1 | 3 | 3 | 9 | `104` |
| 4 | 7 | 4 | 9 | lote |
| 8 | 8 | 1 | 9 | `1` |
| 9 | 9 | 1 | X | `T` |
| 10 | 11 | 2 | 9 | `01` registrada; `02` sem registro/serviços |
| 12 | 13 | 2 | 9 | zeros |
| 14 | 16 | 3 | 9 | `030` |
| 17 | 17 | 1 | X | branco |
| 18 | 18 | 1 | 9 | tipo de inscrição |
| 19 | 33 | 15 | 9 | CPF/CNPJ |
| 34 | 39 | 6 | 9 | **zeros** (no retorno o código vem em 60-65) |
| 40 | 53 | 14 | 9 | uso Caixa |
| 54 | 58 | 5 | 9 | agência |
| 59 | 59 | 1 | X | DV da agência |
| 60 | 65 | 6 | 9 | **código do beneficiário** |
| 66 | 72 | 7 | 9 | modelo personalizado |
| 73 | 73 | 1 | 9 | zero |
| 74 | 103 | 30 | X | nome da empresa |
| 104 | 183 | 80 | X | brancos (mensagens 1/2) |
| 184 | 191 | 8 | 9 | número do retorno (controle Caixa) |
| 192 | 199 | 8 | 9 | data de gravação DDMMAAAA |
| 200 | 207 | 8 | 9 | **data do crédito** (quando houver) |
| 208 | 209 | 2 | X | zeros |
| 210 | 235 | 26 | X | brancos |
| 236 | 237 | 2 | X | zeros |
| 238 | 240 | 3 | X | brancos |

### 4.3 Segmento T

| De | Até | Tam | Tipo | Conteúdo |
|---|---|---|---|---|
| 1 | 3 | 3 | 9 | `104` |
| 4 | 7 | 4 | 9 | lote |
| 8 | 8 | 1 | 9 | `3` |
| 9 | 13 | 5 | 9 | nº sequencial no lote |
| 14 | 14 | 1 | X | `T` |
| 15 | 15 | 1 | X | branco |
| 16 | 17 | 2 | 9 | **código de movimento retorno (ocorrência)** — tabela 4.7 |
| 18 | 22 | 5 | 9 | zeros (uso Caixa) |
| 23 | 23 | 1 | 9 | zero |
| 24 | 29 | 6 | 9 | **código do beneficiário** |
| 30 | 32 | 3 | 9 | zeros |
| 33 | 35 | 3 | 9 | nº do banco de pagadores (só ocorrências 36-38) |
| 36 | 36 | 1 | 9 | `0` |
| 37 | 38 | 2 | X | brancos |
| 39 | 39 | 1 | 9 | modalidade SINCO (`0` para nosso número de 17) |
| 40 | 41 | 2 | 9 | **modalidade** (`14`, `11`, `21`, `24`) |
| 42 | 56 | 15 | 9 | **nosso número (15)** |
| 57 | 57 | 1 | 9 | **DV do nosso número** |
| 58 | 58 | 1 | 9 | carteira `1` |
| 59 | 69 | 11 | X | **seu número** (número do documento) |
| 70 | 73 | 4 | X | brancos |
| 74 | 81 | 8 | 9 | **vencimento** DDMMAAAA |
| 82 | 96 | 15 | 9 | **valor nominal** (manual imprime "9(013)", mas o campo tem 15 posições) |
| 97 | 99 | 3 | 9 | banco recebedor (outro banco; ver dúvida sobre zeros × `104`) |
| 100 | 104 | 5 | 9 | agência recebedora |
| 105 | 105 | 1 | 9 | DV da agência recebedora |
| 106 | 130 | 25 | X | **identificação do título na empresa (uso da empresa)** — o que foi enviado em P 196-220 |
| 131 | 132 | 2 | 9 | moeda `09` |
| 133 | 133 | 1 | 9 | tipo de inscrição do pagador (manual: zeros) |
| 134 | 148 | 15 | 9 | CPF/CNPJ do pagador (manual: zeros) |
| 149 | 188 | 40 | X | nome do pagador |
| 189 | 198 | 10 | X | brancos |
| 199 | 213 | 15 | 9 | **valor da tarifa / custas** |
| 214 | 223 | 10 | X | **motivos da ocorrência**: até 5 códigos de 2 caracteres (alfanuméricos!) — ver 4.8 |
| 224 | 240 | 17 | X | brancos |

### 4.4 Segmento U

| De | Até | Tam | Tipo | Conteúdo |
|---|---|---|---|---|
| 1 | 3 | 3 | 9 | `104` |
| 4 | 7 | 4 | 9 | lote |
| 8 | 8 | 1 | 9 | `3` |
| 9 | 13 | 5 | 9 | nº sequencial no lote |
| 14 | 14 | 1 | X | `U` |
| 15 | 15 | 1 | X | branco |
| 16 | 17 | 2 | 9 | código de movimento retorno (igual ao T) |
| 18 | 32 | 15 | 9 | **juros / multa / encargos** pagos |
| 33 | 47 | 15 | 9 | **desconto concedido** |
| 48 | 62 | 15 | 9 | **abatimento** concedido/cancelado |
| 63 | 77 | 15 | 9 | IOF recolhido |
| 78 | 92 | 15 | 9 | **valor pago pelo pagador** |
| 93 | 107 | 15 | 9 | **valor líquido a ser creditado** |
| 108 | 122 | 15 | 9 | outras despesas (custas cartorárias) |
| 123 | 137 | 15 | 9 | outros créditos |
| 138 | 145 | 8 | 9 | **data da ocorrência** DDMMAAAA (data do pagamento na liquidação) |
| 146 | 153 | 8 | 9 | **data do crédito** DDMMAAAA |
| 154 | 157 | 4 | 9 | zeros |
| 158 | 165 | 8 | 9 | data do débito da tarifa |
| 166 | 180 | 15 | 9 | código do pagador no banco de pagadores |
| 181 | 210 | 30 | 9 | zeros |
| 211 | 213 | 3 | 9 | zeros (banco correspondente) |
| 214 | 233 | 20 | 9 | zeros (nosso número no correspondente) |
| 234 | 240 | 7 | X | brancos |

(O manual traz uma segunda variante do U para ocorrências de banco de pagadores — 154-156 número, 157-176 nome,
177/178 ajuste de vencimento/emissão, 179-180 modelo, 181 via de entrega, 182-183 espécie, 184 aceite,
185-199 código do pagador — que não usaremos.)

Tarifa: vem no T 199-213. Conferência: `pago − líquido` deve bater com a tarifa descontada no crédito
(laravel-boleto calcula a tarifa assim); a ocorrência 28 traz débitos de tarifa avulsos.

### 4.5 Trailer de lote — tipo 5 (retorno)

Mesmo desenho da remessa (seção 3.6): 18-23 quantidade de registros do lote; 24-29/30-46 quantidade e valor da
cobrança simples; 47-92 caucionada/descontada; 93-123 zeros (o manual escreve "93-115 X(031)", inconsistente;
31 posições = 93-123); 124-240 brancos.

### 4.6 Trailer de arquivo — tipo 9 (retorno)

Igual à remessa: 4-7 `9999`, 18-23 quantidade de lotes, 24-29 quantidade de registros, 30-240 brancos.

### 4.7 Códigos de movimento do retorno (nota C044)

| Cód. | Descrição | Tratamento sugerido no ERP |
|---|---|---|
| 01 | Solicitação de impressão de títulos confirmada | informativo |
| **02** | **Entrada confirmada** (pode trazer motivo não impeditivo em 214-223) | título registrado |
| **03** | **Entrada rejeitada** | registro recusado + motivos |
| 04 | Transferência de carteira/entrada | informativo |
| 05 | Transferência de carteira/baixa | informativo |
| **06** | **Liquidação** (motivos = canal, forma, float) | baixa por pagamento |
| 07 | Confirmação do recebimento da instrução de desconto | |
| 08 | Confirmação do recebimento do cancelamento do desconto | |
| **09** | **Baixa** (motivos = quem baixou: 09-14) | baixa sem pagamento |
| 12 | Confirmação recebimento instrução de abatimento | |
| 13 | Confirmação recebimento cancelamento de abatimento | |
| 14 | Confirmação recebimento alteração de vencimento | |
| 17 | (citado na nota C044 junto de 06/09 para motivos de liquidação/baixa; não aparece na lista; ACBr = "liquidação após baixa ou título não registrado") | tratar como liquidação |
| 19 | Confirmação recebimento instrução de protesto | |
| 20 | Confirmação recebimento sustação/cancelamento de protesto | |
| 23 | Remessa a cartório | |
| 24 | Retirada de cartório | |
| 25 | Protestado e baixado | baixa |
| **26** | **Instrução rejeitada** | instrução recusada + motivos |
| 27 | Confirmação do pedido de alteração de outros dados (resposta a 31/33) | |
| **28** | **Débito de tarifas/custas** (motivos = tabela B) | lançar tarifa |
| **30** | **Alteração de dados rejeitada** | |
| 35-41 | Banco de pagadores (confirmações/rejeições) | — |
| 44 | Estorno de baixa / liquidação | estornar baixa |
| 45 | Alteração de dados (feita no sistema on-line do SIGCB) | |
| 46 | Liquidação on-line | baixa por pagamento |
| 47 | Estorno de liquidação on-line | estornar |
| 51 / 52 / 53 | Título DDA reconhecido / não reconhecido pelo pagador / recusado pela CIP | informativo |
| 61 | Confirmação de alteração do valor nominal | |
| 62 | Confirmação de alteração do valor/percentual mínimo/máximo | |

### 4.8 Motivos (T 214-223, até 5 × 2 caracteres)

**A — com os movimentos 02, 03, 26 e 30 (rejeições, impeditivas e não impeditivas).** Mais comuns:

| Cód. | Descrição | Cód. | Descrição |
|---|---|---|---|
| 04 | Código do movimento não permitido p/ carteira | 37 | Código para protesto inválido |
| 05 | Código do movimento inválido | 38 | Prazo para protesto inválido |
| 06 | Tipo/número inscrição beneficiário inválido | 42 | Código para baixa/devolução inválido |
| 07 | Agência/conta/DV inválidos | 43 | Prazo para baixa/devolução inválido |
| 08 | Nosso número inválido | 45 | Nome do pagador não informado |
| 09 | Nosso número duplicado | 46 | Tipo/número de inscrição do pagador inválidos |
| 10 | Carteira inválida | 47 | Endereço do pagador não informado |
| 13 | Identificação da emissão do boleto inválida | 48 | CEP inválido |
| 14 | Identificação da distribuição do boleto inválida | 49 | CEP sem praça de cobrança |
| 16 | Data de vencimento inválida | 51 | CEP incompatível com a UF |
| 17 | Vencimento anterior à emissão | 52 | UF inválida |
| 20 | Valor do título inválido | 57/58/59 | Código / data / valor da multa inválidos |
| 21 | Espécie do título inválida | 60 | Movimento para título não cadastrado |
| 23 | Aceite inválido | 63 | Entrada para título já cadastrado |
| 24 | Data da emissão inválida | 73 | Código do beneficiário inválido |
| 26 | Código de juros de mora inválido | 74 | Beneficiário não pertence à cobrança eletrônica |
| 27 | Valor/taxa de juros inválido | 79 | Número sequencial do arquivo inválido |
| 28 | Código do desconto inválido | 80 | Versão do layout do arquivo inválida |
| 29 | Desconto ≥ valor do título | 81 / 82 | Literal REMESSA-TESTE só na fase de testes / obrigatória na fase de testes |
| 33/34 | Abatimento inválido / ≥ valor do título | 87 / 88 | Número da remessa inválido / menor ou igual à anterior |
| | | 90-98 | Sequencial, segmentos, quantidades de registros/lotes divergentes |

Códigos com letras (todos no manual, seção C047-A): AA cód. desconto sem data/valor; AC forma de cadastramento
inválida; AD datas de desconto fora de ordem; AE data de desconto após o vencimento; AF título não está "em aberto";
AI data de protesto/devolução anterior à atual; A4 pagador DDA; VB registro duplicado; VC beneficiário deve ser
padrão CNAB240; VE número do documento inválido; VN forma de emissão inválida; VO/VP forma de entrega inválida;
VR/VS tipo/percentual de juros ao mês inválido; VW prazo de multa inválido; VX/VY/VZ descontos fora de ordem
decrescente; WT literal da remessa inválida; WY dias de protesto fora de 2-90; XY prazo de desconto/multa sem
valor; YA data de juros inválida; YB data de desconto inválida; YC e-mail inválido; YD código de ocorrência
inválido; YG remessa sem registro tipo 9; YJ trailer não encontrado; YY dias de devolução fora de 1-999;
ZW data/valor sem código de desconto; ZY desconto de valor fixo exige valor do título; CA-CL pagamento parcial.
A lista completa (≈ 260 códigos) está nas páginas 63-66 do PDF.

**B — com o movimento 28 (tarifas/custas):** 01 extrato de posição; 02 manutenção de título vencido; 03 sustação;
04 protesto; 05 outras instruções; 06 outras ocorrências; 07 envio de duplicata; 08 custas de protesto;
09 custas de sustação; 10 cartório distribuidor; 11 edital; 12 redisponibilização de retorno; 13 tarifa de
registro cobrada na baixa/liquidação; 14 reapresentação automática; 15 banco de pagadores; 16 fax; 17 aviso
por e-mail; 18/19 boleto pré-impresso matricial/A4; 20 boleto padrão Caixa; 21 boleto/carnê; 31 aviso de vencido;
42 alteração cadastral sem aviso; 45 2ª via.

**C — com os movimentos 06, 09 e 17 (posição 214-215 = canal):** liquidação: 02 casa lotérica, 03 agência Caixa,
04 compensação eletrônica, 05 compensação convencional, 06 internet banking, 07 correspondente bancário,
08 em cartório; baixa: 09 comandada banco, 10 comandada cliente via arquivo, 11 comandada cliente on-line,
12 decurso de prazo — cliente, 13 decurso de prazo — banco, 14 protestado.
**D — 216-217 (liquidações 02, 03 e 08):** 01 dinheiro, 02 cheque. **E — 218-219:** float (dias) do canal.

---

## 5. Nosso número, DVs e código de barras SIGCB

### 5.1 Nosso número (nota G069)

- 17 posições: **`CC` + 15 dígitos livres** — `CC` = `14` (registrado, emissão beneficiário) é o nosso caso;
  `11` registrado/emissão Caixa (na entrada pode ir zerado e a Caixa numera); `21`/`24` sem registro.
  Os 15 dígitos **não podem se repetir** no convênio, em nenhuma modalidade.
- Visto de outra forma (ACBr): `1º dígito` = tipo de cobrança (`1` registrada, `2` sem registro) e `2º dígito` =
  emissor (`4` beneficiário, `1` Caixa).
- **No arquivo de remessa vai sem DV** (P 41-42 modalidade + 43-57 número). **O retorno traz o DV** em T 57.
- No boleto: `14NNNNNNNNNNNNNNN-D`, ex. `14900000000000352-2`.
- Carnê: `14` + 13 dígitos do sequencial + `SS` (parcela, gerada pela Caixa via Y-08) — não usaremos.

### 5.2 Módulo 11 da Caixa (notas G009-G012 e ACBr)

Pesos 2 a 9 da direita para a esquerda (recomeça em 2 depois do 9); `DV = 11 − (soma mod 11)`; **se o resultado
for maior que 9 (10 ou 11), DV = 0.** Vale para:

- DV do **nosso número**: sobre os 17 dígitos `CC` + 15.
- DV do **código do beneficiário**: sobre os 6 dígitos.
- DV do **campo livre**: sobre as 24 primeiras posições do campo livre.

DV geral do código de barras (posição 5): módulo 11 padrão Febraban — pesos 2-9 sobre as 43 posições sem o DV;
resultado 0, 10 ou 11 → **1**.

### 5.3 Código de barras (44 posições) e campo livre SIGCB

| Pos. | Tam | Conteúdo |
|---|---|---|
| 1-3 | 3 | `104` |
| 4 | 1 | moeda `9` |
| 5 | 1 | DV geral |
| 6-9 | 4 | fator de vencimento |
| 10-19 | 10 | valor (2 decimais) |
| 20-25 | 6 | **código do beneficiário** |
| 26 | 1 | **DV do código do beneficiário** (módulo 11) |
| 27-29 | 3 | nosso número — sequência 1 = posições 3-5 do nosso número de 17 |
| 30 | 1 | constante 1 = 1ª posição do nosso número (`1` registrada / `2` sem registro) |
| 31-33 | 3 | nosso número — sequência 2 = posições 6-8 |
| 34 | 1 | constante 2 = 2ª posição do nosso número (`4` emissão beneficiário) |
| 35-43 | 9 | nosso número — sequência 3 = posições 9-17 |
| 44 | 1 | **DV do campo livre** (módulo 11 sobre 20-43) |

ACBr (`MontarCodigoBarras`) e laravel-boleto (`getCampoLivre`) montam exatamente assim. Para **código de
7 dígitos** os dois colocam os 7 dígitos em 20-26 **sem DV** (o 7º dígito ocupa o lugar do DV) — confirmar com a Caixa.

**Exemplo conferido (CIGAM, recalculado):** beneficiário `409437` → DV `9`; nosso número `14900000000000352` → DV `2`;
campo livre `409437 9 900 1 000 4 000000352` → DV `3`; vencimento fator `5947`, valor `0000303800` → DV geral `6`;
código de barras `10496594700003038004094379900100040000003523`.

Linha digitável: padrão Febraban (campo 1 = 1-4 + 20-24 + DV módulo 10; campo 2 = 25-34 + DV10; campo 3 = 35-44 +
DV10; campo 4 = DV geral; campo 5 = fator + valor).

---

## 6. Diferenças entre manual e ACBr e pontos a confirmar

| # | Ponto | Manual 2017 | ACBr / outras | Decisão sugerida |
|---|---|---|---|---|
| 1 | Versão do layout (header arquivo/lote) | `101` / `060` | ACBr padrão `050`/`030` (manual 2007); laravel `101`/`060` ou `107`/`067` | Usar `101`/`060`; **confirmar com a Caixa no cadastro do convênio** (motivo 80 se errado). Deixar configurável. |
| 2 | Código do beneficiário de 7 dígitos | não previsto (sempre 6) | laravel: versão 107/067, código em 59-65 (arq.), 34-40 e 60-65=zeros (lote), 24-30 (P), campo livre sem DV | Só implementar se o convênio piloto tiver 7 dígitos; pedir à Caixa o manual que define 107/067. |
| 3 | P 24-40 | 24-29 código, 30-39 zeros, 40 `0` | ACBr 24-30 `código+"0"`, 31-40 zeros | Equivalente para 6 dígitos. Seguir o manual. |
| 4 | R 180-229 | brancos (uso Caixa); e-mail no Y-04 | ACBr põe o e-mail do pagador (manual 2007) | Brancos; e-mail só pelo Y-04 se a entrega for por e-mail pela Caixa. |
| 5 | Data da multa ausente | assume o **vencimento** (anterior ao vencimento → D+1) | ACBr manda vencimento + 1 se não houver data | Enviar sempre a data explícita (vencimento + 1, como no boleto impresso). |
| 6 | Q 210-212 | zeros `9(003)` | ACBr manda brancos com versão 050 | Zeros. |
| 7 | P 240 | `1` não autoriza / `2` autoriza pagamento parcial | ACBr branco; laravel branco | Enviar `1`; confirmar se branco é aceito. |
| 8 | P 224/225-227 | `1` baixar + prazo 1-999 (brancos = D+5, `000` = D+1); `2` só com protesto | ACBr calcula pela data de baixa; laravel envia `2` quando há protesto | Sem protesto: `1` + dias de baixa do convênio; com protesto: `1` + protesto (o protesto prevalece). |
| 9 | Motivos no retorno (T 214-223) | até 5 códigos alfanuméricos | ACBr lê só 214-215 e converte para inteiro (perde `AA`, `VB` etc.); laravel lê os 5 pares | Ler os 5 pares como texto. |
| 10 | Banco recebedor (T 97-99) | campo: "se liquidado na Caixa, virá zerado"; nota C045: "nos canais Caixa será `104`" | ACBr troca 0 por 104 | Tratar `000` e `104` como Caixa. |
| 11 | Pagador no T 133-148 | "zeros" | ACBr lê CPF/CNPJ dali | Não depender; casar pelo nosso número. |
| 12 | Totais do trailer de lote | "só para o retorno" | ACBr/laravel preenchem | Preencher quantidade e valor. ACBr usa `ARemessa.Count − 1` como quantidade de títulos — conferir. |
| 13 | Erros de digitação do manual | T 82-96 "9(013)"; trailer de lote retorno "93-115 X(031)"; trailer de arquivo "36-240 X(105)" | — | Usar os tamanhos que fecham 240 (15, 93-123, 205). |
| 14 | Situação no header do retorno | G021 (uso do banco) fala em `RETORNO-TESTE`; o campo 172-191 é "uso do banco" e 192-211 aponta G021/G022 | ACBr não lê | Procurar `RETORNO-TESTE` em 172-211 e registrar; **confirmar com arquivo real**. |
| 15 | Header de retorno com 7 dígitos | sempre 59-64 (6) | ACBr testa versão `047` e lê a "conta" em 59-64/65 | Confirmar com retorno real se o convênio tiver 7 dígitos. |
| 16 | Ocorrência 17 | só citada na nota C044 | ACBr: liquidação após baixa/não registrado | Tratar como liquidação, com alerta. |
| 17 | Extensão do retorno | manual: "`.rem` (tipo Retorno)" | — | Aceitar qualquer extensão; identificar pelo header (`104`, `143` = `2`). |
| 18 | Ordem dos segmentos | P, Q, R, S, Y | ACBr gera S se houver mensagem 3+ | Gerar P, Q e R (sempre que houver multa/desconto 2-3/mensagem). |

**Conferir com arquivo real/Caixa antes de produção:** versão de layout aceita pelo convênio (101/060 × 050/030 ×
107/067); tamanho do código do beneficiário; DV da agência; se o convênio é "emissão beneficiário" (modalidade 14,
emissão 2, entrega 0); faixa de nosso número livre; retorno de pré-crítica contratado ou não; nome de arquivo exigido
pelo meio de transmissão; envio de amostras de boleto; e, no retorno, os pares de motivo em 214-223, o banco
recebedor e a literal RETORNO-TESTE.
