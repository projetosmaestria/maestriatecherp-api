# Sicoob (756) — CNAB 240 de cobrança: remessa e retorno

Levantamento de 30/11/2026 para o gerador de remessa e o leitor de retorno da cobrança Sicoob no SAX Web (Node.js).
Todas as posições são **1-based e inclusivas** (como nos manuais). Nos campos numéricos com decimais, "13,2" quer dizer
15 dígitos sem vírgula, sendo os 2 últimos os centavos (ex.: R$ 10,40 → `000000000001040`).

## 1. Fontes

| # | Fonte | Versão / data | Observação |
|---|---|---|---|
| 1 | **Planilha oficial do Sicoob "Layout CNAB240"** (`Instruções para montagem e validação de boletos de cobrança`), publicada na biblioteca de documentos do Sicoob — https://www.sicoob.com.br/web/sicoobcentrosulmineiro/relatorios/-/document_library/O3r9u4hoQPtB/view/227634079 (arquivo `https://www.sicoob.com.br/documents/2866422/227634079/Layout+CNAB240.xls`) | Aba "Introdução": *Atualização 18/03/2020*; arquivo salvo em 15/10/2024 (já traz o novo fator de vencimento de 22/02/2025). Abas usadas: `03.Remessa - Opção CNAB240`, `04.Retorno - Opção CNAB240`, `02.Especificações do Boleto`, `01.Contracapa` | Cópia guardada sem alteração em [`sicoob_cobranca_layout_cnab240_2024-10.xls`](sicoob_cobranca_layout_cnab240_2024-10.xls) (sha1 `c2c81217557079d0b70cd2464696926e48b7fda3`). A planilha é protegida contra escrita (abre normalmente no Excel/LibreOffice). **É a fonte de verdade deste documento.** Não foi achado um PDF oficial "Layout CNAB 240 – Cobrança Bancária" público; os PDFs do Sicoob encontrados (Sicoobnet "Manual de Importação de Arquivos CNAB 240" v1.1 de 09/06/2017 e "Guia de importação de arquivos CNAB 240") tratam de **pagamentos**, não de cobrança. |
| 2 | **ACBr** — `Fontes/ACBrBoleto/ACBrBancoSicoob.pas` (classe `TACBrBancoSicoob`), espelho GitHub `frones/ACBr`, ramo `master`, último commit do arquivo `eddbfd9e72e6818346b30e002ae312c69a8fc066` (12/05/2025) | `fpLayoutVersaoArquivo = 81`, `fpLayoutVersaoLote = 40` | Base do desktop do cliente. Métodos conferidos: `GerarRegistroHeader240`, `GerarRegistroTransacao240` (P, Q, R, S), `GerarRegistroTrailler240`, `LerRetorno240` (T, U, W), `CalcularDigitoVerificador`, `MontarCodigoBarras`, `CodOcorrenciaToTipo`, `CodMotivoRejeicaoToDescricao`. |
| 3 | **laravel-boleto** (`eduardokum/laravel-boleto`, `master`, commit `50024ae7`) — `src/Cnab/Remessa/Cnab240/Banco/Bancoob.php`, `src/Cnab/Retorno/Cnab240/Banco/Bancoob.php`, `src/Boleto/Banco/Bancoob.php` | — | Só para confirmar divergências. |

## 2. Visão geral do arquivo de remessa

- Codificação **ANSI (Windows-1252)**, quebra de linha **CRLF**, toda linha com **exatamente 240 posições** (planilha: *"O arquivo de remessa deve ser gerado no padrão Windows (CR+LF) e codificação ANSI"*). Recomenda-se texto sem acentos e em maiúsculas nos campos alfa, como a maioria dos bancos aceita (ver seção 7).
- Estrutura: `0` header de arquivo → `1` header de lote → para cada título **P, Q, R, S** (o Sicoob diz "4 segmentos de 240 posições para cada um dos títulos"; R e S podem ir com os campos zerados/brancos; o segmento Y-50, rateio de crédito, é opcional) → `5` trailer de lote → `9` trailer de arquivo.
- Numeração de registros no lote (pos. 9–13): começa em `00001` no primeiro P e soma 1 a cada segmento (P=1, Q=2, R=3, S=4, próximo P=5...).
- Lote: `0001` no primeiro lote; os demais somam 1 (um arquivo de cobrança normalmente tem um lote).
- Totais (ACBr, com P+Q+R+S): trailer de lote = `4 × títulos + 2`; trailer de arquivo = `4 × títulos + 4`.

Legenda da coluna "Origem": **K** constante; **C** dado do contrato/convênio de cobrança (conta do beneficiário); **E** dado da empresa (beneficiário); **T** dado do título; **P** dado do pagador; **A** dado do arquivo (data/hora/sequência).

### 2.1 Como vão cooperativa, conta, código do beneficiário e convênio

| Dado | Onde vai | Formato |
|---|---|---|
| Cooperativa (prefixo/"agência") | Header arq. 53–57 + DV 58; header lote 54–58 + DV 59; P 18–22 + DV 23 | 5 dígitos com zero à esquerda (ex.: `03009`) + 1 DV. ACBr grava `'0' + agência(4)` e o DV cadastrado (padrão `'0'`). No retorno o Sicoob devolve o DV do prefixo como `0`. |
| Conta corrente | Header arq. 59–70 + DV 71; header lote 60–71 + DV 72; P 24–35 + DV 36 | 12 dígitos + 1 DV. DV Ag/Conta: header arq. 72 = `0`; header lote 73 e P 37 = branco. |
| **Código do beneficiário (cliente)** | **Não vai em campo próprio da remessa**. Entra só no cálculo do DV do nosso número (10 dígitos, **com o DV do cliente**) e no código de barras (7 dígitos). | O código do cliente é diferente da conta corrente (planilha, item 3.7). |
| Convênio | Header arq. 33–52 e header lote 34–53 | Manual: **brancos** na remessa. No retorno o header de lote traz o "código convênio da cooperativa" ou brancos. (ACBr grava `Convenio` no header de arquivo — ver seção 6.) |
| Carteira | P 58 | 1 dígito (ex.: `1` = simples; a planilha cita carteiras `1` ou `3`). |
| Modalidade | Dentro do nosso número, P 38–57, posições 13–14 do campo (P 50–51) | 2 dígitos (ex.: `01` simples com registro; a "Contracapa" mostra `1/01-Cobrança Simples`). |

## 3. Remessa — registros

### 3.1 Header de arquivo (registro 0)

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | Num | Banco `756` | K |
| 4 | 7 | 4 | Num | Lote `0000` | K |
| 8 | 8 | 1 | Num | Tipo de registro `0` | K |
| 9 | 17 | 9 | Alfa | Brancos | K |
| 18 | 18 | 1 | Num | Tipo inscrição da empresa: `1` CPF, `2` CNPJ | E |
| 19 | 32 | 14 | Num | CPF/CNPJ da empresa | E |
| 33 | 52 | 20 | Alfa | Convênio: **brancos** | K |
| 53 | 57 | 5 | Num | Prefixo da cooperativa | C |
| 58 | 58 | 1 | Alfa | DV do prefixo | C |
| 59 | 70 | 12 | Num | Conta corrente | C |
| 71 | 71 | 1 | Num | DV da conta | C |
| 72 | 72 | 1 | Alfa | DV Ag/Conta: `0` | K |
| 73 | 102 | 30 | Alfa | Nome da empresa | E |
| 103 | 132 | 30 | Alfa | `SICOOB` | K |
| 133 | 142 | 10 | Alfa | Brancos | K |
| 143 | 143 | 1 | Num | `1` = remessa (`2` no retorno) | K |
| 144 | 151 | 8 | Num | Data de geração DDMMAAAA | A |
| 152 | 157 | 6 | Num | Hora de geração HHMMSS | A |
| 158 | 163 | 6 | Num | **NSA** — sequencial do arquivo, controlado pela empresa, +1 a cada arquivo | A |
| 164 | 166 | 3 | Num | Versão do layout do arquivo `081` | K |
| 167 | 171 | 5 | Num | Densidade `00000` | K |
| 172 | 191 | 20 | Alfa | Reservado banco: brancos | K |
| 192 | 211 | 20 | Alfa | Reservado empresa: brancos | K |
| 212 | 240 | 29 | Alfa | Brancos | K |

Soma: 3+4+1+9+1+14+20+5+1+12+1+1+30+30+10+1+8+6+6+3+5+20+20+29 = **240**.

### 3.2 Header de lote (registro 1)

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | Num | `756` | K |
| 4 | 7 | 4 | Num | Lote `0001` | K |
| 8 | 8 | 1 | Num | `1` | K |
| 9 | 9 | 1 | Alfa | Operação `R` (retorno: `T`) | K |
| 10 | 11 | 2 | Num | Serviço `01` (cobrança) | K |
| 12 | 13 | 2 | Alfa | Brancos | K |
| 14 | 16 | 3 | Num | Versão do layout do lote `040` (retorno vem `044`) | K |
| 17 | 17 | 1 | Alfa | Branco | K |
| 18 | 18 | 1 | Num | Tipo inscrição `1`/`2` | E |
| 19 | 33 | 15 | Num | CPF/CNPJ (15, zeros à esquerda) | E |
| 34 | 53 | 20 | Alfa | Convênio: brancos | K |
| 54 | 58 | 5 | Num | Prefixo da cooperativa | C |
| 59 | 59 | 1 | Alfa | DV do prefixo | C |
| 60 | 71 | 12 | Num | Conta corrente | C |
| 72 | 72 | 1 | Num | DV da conta | C |
| 73 | 73 | 1 | Alfa | DV Ag/Conta: branco | K |
| 74 | 103 | 30 | Alfa | Nome da empresa | E |
| 104 | 143 | 40 | Alfa | Mensagem 1: brancos | K |
| 144 | 183 | 40 | Alfa | Mensagem 2: brancos | K |
| 184 | 191 | 8 | Num | Número remessa/retorno (sequência de envio; se não informado o retorno vem com zeros) | A |
| 192 | 199 | 8 | Num | Data de gravação DDMMAAAA | A |
| 200 | 207 | 8 | Num | Data do crédito `00000000` | K |
| 208 | 240 | 33 | Alfa | Brancos | K |

Soma: 3+4+1+1+2+2+3+1+1+15+20+5+1+12+1+1+30+40+40+8+8+8+33 = **240**.

### 3.3 Segmento P (obrigatório)

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | Num | `756` | K |
| 4 | 7 | 4 | Num | Lote `0001` | K |
| 8 | 8 | 1 | Num | `3` | K |
| 9 | 13 | 5 | Num | Nº sequencial do registro no lote | A |
| 14 | 14 | 1 | Alfa | `P` | K |
| 15 | 15 | 1 | Alfa | Branco | K |
| 16 | 17 | 2 | Num | **Código de movimento remessa** (tabela 3.8) | T |
| 18 | 22 | 5 | Num | Prefixo da cooperativa | C |
| 23 | 23 | 1 | Alfa | DV do prefixo | C |
| 24 | 35 | 12 | Num | Conta corrente | C |
| 36 | 36 | 1 | Num | DV da conta | C |
| 37 | 37 | 1 | Alfa | DV Ag/Conta: branco | K |
| 38 | 57 | 20 | Alfa | **Nosso número** — ver 3.3.1 | T/C |
| 58 | 58 | 1 | Num | Carteira | C |
| 59 | 59 | 1 | Num | Forma de cadastramento `0` | K |
| 60 | 60 | 1 | Alfa | Tipo de documento: branco | K |
| 61 | 61 | 1 | Num | **Emissão do boleto**: `1` Sicoob emite, `2` beneficiário emite | C |
| 62 | 62 | 1 | Alfa | **Distribuição do boleto**: `1` Sicoob distribui, `2` beneficiário distribui | C |
| 63 | 77 | 15 | Alfa | **Número do documento** (nº da duplicata/fatura; aparece no boleto) | T |
| 78 | 85 | 8 | Num | Vencimento DDMMAAAA | T |
| 86 | 100 | 13,2 | Num | Valor nominal | T |
| 101 | 105 | 5 | Num | Agência cobradora `00000` | K |
| 106 | 106 | 1 | Alfa | DV agência cobradora: branco | K |
| 107 | 108 | 2 | Num | **Espécie do título** (tabela 3.9) | T |
| 109 | 109 | 1 | Alfa | **Aceite**: `A` / `N` (a planilha recomenda `N` no boleto) | T |
| 110 | 117 | 8 | Num | Data de emissão DDMMAAAA | T |
| 118 | 118 | 1 | Num | **Código de juros**: `0` isento, `1` valor por dia, `2` taxa mensal | T/C |
| 119 | 126 | 8 | Num | **Data de início dos juros** (DDMMAAAA). Deve ser **maior** que o vencimento; se não informada (zeros), o Sicoob usa vencimento + 1 dia | T |
| 127 | 141 | 13,2 | Num | **Juros**: R$ por dia (código 1) ou % ao mês (código 2; ex.: `000000000000220` = 2,20%) | T/C |
| 142 | 142 | 1 | Num | Código do desconto 1: `0` sem, `1` valor fixo até a data, `2` % até a data, `3` valor por antecipação dia corrido, `4` valor por antecipação dia útil, `5` % sobre o nominal dia corrido, `6` % sobre o nominal dia útil, `7` cancelamento de desconto (só com movimento `31`). Os 3 descontos devem ser todos em valor ou todos em %; códigos 1 e 2 exigem a data | T |
| 143 | 150 | 8 | Num | Data limite do desconto 1 DDMMAAAA (zeros se não houver) | T |
| 151 | 165 | 13,2 | Num | Valor/percentual do desconto 1 | T |
| 166 | 180 | 13,2 | Num | Valor do IOF (zeros) | T |
| 181 | 195 | 13,2 | Num | Valor do abatimento | T |
| 196 | 220 | 25 | Alfa | **Identificação do título na empresa** ("seu número" / chave de controle do ERP; volta no retorno T 106–130) | T |
| 221 | 221 | 1 | Num | **Código de protesto**: `1` protestar dias corridos, `2` protestar dias úteis, `3` não protestar/não negativar, `8` negativação sem protesto, `9` cancelamento de protesto/negativação automática (só com movimento `31`) | T/C |
| 222 | 223 | 2 | Num | Prazo para protesto (dias após o vencimento); `00` = não protestar | T/C |
| 224 | 224 | 1 | Num | Código para baixa/devolução `0` | K |
| 225 | 227 | 3 | Alfa | Dias para baixa/devolução: brancos | K |
| 228 | 229 | 2 | Num | Moeda `09` (real) | K |
| 230 | 239 | 10 | Num | Nº do contrato da operação de crédito; simples com registro = `0000000000` | C |
| 240 | 240 | 1 | Alfa | Branco | K |

Soma: 3+4+1+5+1+1+2+5+1+12+1+1+20+1+1+1+1+1+15+8+15+5+1+2+1+8+1+8+15+1+8+15+15+15+25+1+2+1+3+2+10+1 = **240**.

#### 3.3.1 Nosso número (P 38–57, 20 posições)

| Posição no campo | Posição no registro | Tam | Conteúdo |
|---|---|---|---|
| 1–10 | 38–47 | 10 | **NumTitulo**: nosso número **com o DV**, alinhado à direita com zeros (ex.: nº 21, DV 8 → `0000000218`). Se o **Sicoob emite** o boleto (P 61 = `1`): preencher com **zeros** (o banco numera). |
| 11–12 | 48–49 | 2 | **Parcela**: `01` se parcela única |
| 13–14 | 50–51 | 2 | **Modalidade** (contrato; ex.: `01`) |
| 15 | 52 | 1 | **Tipo de formulário**: `1` autocopiativo, `3` autoenvelopável, `4` A4 sem envelopamento, `6` A4 sem envelopamento 3 vias |
| 16–20 | 53–57 | 5 | Brancos |

Notas: o manual diz que o nosso número tem **7 dígitos + DV** (seção 5); por isso, na prática, P 38–39 ficam `00`. O ACBr monta `PadLeft(nn, 9) + DV` (10 dígitos) + parcela + modalidade (padrão `02` se vazio) + `4` + 5 brancos; o laravel-boleto monta `PadLeft(nn7 + DV, 10)` + `01` + `01` + `4` + brancos — o resultado é o mesmo para números até 7 dígitos.

### 3.4 Segmento Q (obrigatório)

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | Num | `756` | K |
| 4 | 7 | 4 | Num | Lote | K |
| 8 | 8 | 1 | Num | `3` | K |
| 9 | 13 | 5 | Num | Nº sequencial no lote | A |
| 14 | 14 | 1 | Alfa | `Q` | K |
| 15 | 15 | 1 | Alfa | Branco | K |
| 16 | 17 | 2 | Num | Código de movimento (o mesmo do P) | T |
| 18 | 18 | 1 | Num | Tipo inscrição do pagador: `1` CPF, `2` CNPJ | P |
| 19 | 33 | 15 | Num | CPF/CNPJ do pagador | P |
| 34 | 73 | 40 | Alfa | Nome do pagador | P |
| 74 | 113 | 40 | Alfa | Endereço (logradouro, número, complemento) | P |
| 114 | 128 | 15 | Alfa | Bairro | P |
| 129 | 133 | 5 | Num | CEP (5 primeiros dígitos) | P |
| 134 | 136 | 3 | Num | Sufixo do CEP | P |
| 137 | 151 | 15 | Alfa | Cidade | P |
| 152 | 153 | 2 | Alfa | UF | P |
| 154 | 154 | 1 | Num | Tipo inscrição sacador/avalista: `0` não informado, `1` CPF, `2` CNPJ | T |
| 155 | 169 | 15 | Num | CPF/CNPJ do sacador/avalista (zeros se não houver) | T |
| 170 | 209 | 40 | Alfa | Nome do sacador/avalista | T |
| 210 | 212 | 3 | Num | Banco correspondente: `000` (ou `001`/`237` só se contratado banco correspondente com emissão pelo Sicoob) | K |
| 213 | 232 | 20 | Alfa | Nosso número no banco correspondente (brancos se não houver) | K |
| 233 | 240 | 8 | Alfa | Brancos | K |

Soma: 3+4+1+5+1+1+2+1+15+40+40+15+5+3+15+2+1+15+40+3+20+8 = **240**.

### 3.5 Segmento R (descontos 2 e 3, multa, data limite)

| De | Até | Tam | Tipo | Conteúdo / regra | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | Num | `756` | K |
| 4 | 7 | 4 | Num | Lote | K |
| 8 | 8 | 1 | Num | `3` | K |
| 9 | 13 | 5 | Num | Nº sequencial no lote | A |
| 14 | 14 | 1 | Alfa | `R` | K |
| 15 | 15 | 1 | Alfa | Branco | K |
| 16 | 17 | 2 | Num | Código de movimento | T |
| 18 | 18 | 1 | Num | Código do desconto 2 (mesma tabela do P 142) | T |
| 19 | 26 | 8 | Num | Data do desconto 2 | T |
| 27 | 41 | 13,2 | Num | Valor/% do desconto 2 | T |
| 42 | 42 | 1 | Num | Código do desconto 3 | T |
| 43 | 50 | 8 | Num | Data do desconto 3 | T |
| 51 | 65 | 13,2 | Num | Valor/% do desconto 3 | T |
| 66 | 66 | 1 | Alfa | **Código da multa**: `0` isento, `1` valor fixo, `2` percentual | T/C |
| 67 | 74 | 8 | Num | **Data de início da multa** DDMMAAAA — maior que o vencimento; se não informada, vencimento + 1 dia | T |
| 75 | 89 | 13,2 | Num | **Valor/percentual da multa** (ex.: `000000000000220` = 2,20%) | T/C |
| 90 | 99 | 10 | Alfa | Informação ao pagador: brancos | K |
| 100 | 139 | 40 | Alfa | Mensagem 3: brancos | K |
| 140 | 179 | 40 | Alfa | Mensagem 4: brancos | K |
| 180 | 199 | 20 | Alfa | Brancos | K |
| 200 | 207 | 8 | Num | **Data limite de pagamento** DDMMAAAA (zeros se não houver) | T |
| 208 | 210 | 3 | Num | Banco para débito `000` | K |
| 211 | 215 | 5 | Num | Agência para débito `00000` | K |
| 216 | 216 | 1 | Alfa | DV agência débito: branco | K |
| 217 | 228 | 12 | Num | Conta para débito `000000000000` | K |
| 229 | 229 | 1 | Alfa | DV conta débito: branco | K |
| 230 | 230 | 1 | Alfa | DV Ag/Conta débito: branco | K |
| 231 | 231 | 1 | Num | Aviso de débito automático `0` | K |
| 232 | 240 | 9 | Alfa | Brancos | K |

Soma: 3+4+1+5+1+1+2+1+8+15+1+8+15+1+8+15+10+40+40+20+8+3+5+1+12+1+1+1+9 = **240**.

### 3.6 Segmento S (mensagens do boleto — mandado pelo ACBr em todo título)

Tipo de impressão 3 (o único usado; tipos 1 e 2 "não são utilizados"):

| De | Até | Tam | Tipo | Conteúdo | Origem |
|---|---|---|---|---|---|
| 1 | 17 | 17 | — | Controle igual aos outros segmentos (`756`, lote, `3`, sequencial, `S`, branco, movimento) | K/A/T |
| 18 | 18 | 1 | Num | Tipo de impressão `3` | K |
| 19 | 58 | 40 | Alfa | Mensagem 5 | T |
| 59 | 98 | 40 | Alfa | Mensagem 6 | T |
| 99 | 138 | 40 | Alfa | Mensagem 7 | T |
| 139 | 178 | 40 | Alfa | Mensagem 8 | T |
| 179 | 218 | 40 | Alfa | Mensagem 9 | T |
| 219 | 240 | 22 | Alfa | Brancos | K |

Soma: 17+1+40×5+22 = **240**. "As mensagens 5 a 9 prevalecem sobre as anteriores" (as do header de lote e do R, que o Sicoob manda deixar em branco).

### 3.6.1 Segmento Y-50 (rateio de crédito, opcional)

Um registro por destinatário (até 5), logo depois do S do título, só na entrada (movimento 01). A conta da empresa (beneficiário) **não** vai no arquivo: ela fica com o que sobra. Gerado por `segmentoY50` em `services/financeiro/cobranca_bancaria/bancos/sicoob_cnab240.js` (rateio de crédito, chamado 52427).

| De | Até | Tam. | Tipo | Campo | Valor no SAX Web |
|---|---|---|---|---|---|
| 1 | 3 | 3 | Num | Banco | `756` |
| 4 | 7 | 4 | Num | Lote | `0001` |
| 8 | 8 | 1 | Num | Registro | `3` |
| 9 | 13 | 5 | Num | Sequencial no lote | contínuo com P/Q/R/S |
| 14 | 14 | 1 | Alfa | Segmento | `Y` |
| 15 | 15 | 1 | Alfa | Brancos | |
| 16 | 17 | 2 | Num | Movimento | o do P (`01`) |
| 18 | 19 | 2 | Num | Identificação do registro opcional | `50` |
| 20 | 39 | 20 | Num | Cooperativa (5) + DV (1), conta (12) + DV (1) e `0` | como no segmento P |
| 40 | 59 | 20 | Alfa | Nosso número | igual ao P 38–57 |
| 60 | 60 | 1 | Num | Tipo de cálculo | `1` = sobre o valor cobrado |
| 61 | 61 | 1 | Num | Tipo de valor | `1` = percentual |
| 62 | 76 | 15 | Num | Percentual | 3 casas decimais (`10,000` → `000000000010000`) |
| 77 | 79 | 3 | Num | Banco do destinatário | |
| 80 | 84 | 5 | Num | Agência | |
| 85 | 85 | 1 | Alfa | DV da agência | `0` quando não há |
| 86 | 97 | 12 | Num | Conta corrente | |
| 98 | 98 | 1 | Alfa | DV da conta | obrigatório no cadastro do fornecedor |
| 99 | 99 | 1 | Alfa | DV agência/conta | `0` |
| 100 | 139 | 40 | Alfa | Nome do titular | sem acento |
| 140 | 145 | 6 | Num | Parcela | ordem do destinatário, zeros à esquerda (**conferir na homologação**) |
| 146 | 148 | 3 | Num | Dias de floating | `000` |
| 149 | 156 | 8 | Num | Data do crédito | zeros |
| 157 | 166 | 10 | Alfa | Ocorrências (rejeições) | brancos na remessa; preenchido no retorno |
| 167 | 174 | 8 | Alfa | ISPB | brancos (o código do banco já identifica) |
| 175 | 240 | 66 | Alfa | Brancos | |

No retorno, um Y-50 com códigos em 157–166 é a rejeição do rateio daquele destinatário: vira o evento `RATEIO` (aviso no sino). Os movimentos 33/34 (alteração/cancelamento do rateio confirmados) também.

### 3.7 Trailer de lote (5) e trailer de arquivo (9)

Trailer de lote:

| De | Até | Tam | Tipo | Conteúdo | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | Num | `756` | K |
| 4 | 7 | 4 | Num | Lote `0001` | K |
| 8 | 8 | 1 | Num | `5` | K |
| 9 | 17 | 9 | Alfa | Brancos | K |
| 18 | 23 | 6 | Num | Quantidade de registros no lote (header + detalhes + trailer do lote) | A |
| 24 | 29 | 6 | Num | Quantidade de títulos em cobrança simples | A |
| 30 | 46 | 15,2 | Num | Valor total dos títulos em cobrança simples | A |
| 47 | 52 | 6 | Num | Qtd. cobrança vinculada (zeros) | A |
| 53 | 69 | 15,2 | Num | Valor cobrança vinculada (zeros) | A |
| 70 | 75 | 6 | Num | Qtd. cobrança caucionada (zeros) | A |
| 76 | 92 | 15,2 | Num | Valor cobrança caucionada (zeros) | A |
| 93 | 98 | 6 | Num | Qtd. cobrança descontada (zeros) | A |
| 99 | 115 | 15,2 | Num | Valor cobrança descontada (zeros) | A |
| 116 | 123 | 8 | Alfa | Nº do aviso de lançamento: brancos | K |
| 124 | 240 | 117 | Alfa | Brancos | K |

Soma: 3+4+1+9+6+6+17+6+17+6+17+6+17+8+117 = **240**.

Trailer de arquivo:

| De | Até | Tam | Tipo | Conteúdo | Origem |
|---|---|---|---|---|---|
| 1 | 3 | 3 | Num | `756` | K |
| 4 | 7 | 4 | Num | `9999` | K |
| 8 | 8 | 1 | Num | `9` | K |
| 9 | 17 | 9 | Alfa | Brancos | K |
| 18 | 23 | 6 | Num | Quantidade de lotes | A |
| 24 | 29 | 6 | Num | Quantidade de registros do arquivo (todos, inclusive header e trailer de arquivo) | A |
| 30 | 35 | 6 | Num | Contas p/ conciliação `000000` | K |
| 36 | 240 | 205 | Alfa | Brancos | K |

Soma: 3+4+1+9+6+6+6+205 = **240**.

### 3.8 Códigos de movimento de remessa (P/Q/R/S 16–17)

| Código | Significado (planilha Sicoob) | ACBr gera? |
|---|---|---|
| 01 | Entrada de títulos | sim (padrão) |
| 02 | Solicitação de baixa | sim |
| 04 | Concessão de abatimento | sim |
| 05 | Cancelamento de abatimento | sim |
| 06 | Prorrogação de vencimento | sim |
| 07 | Concessão de desconto | sim |
| 08 | Cancelamento de desconto | sim |
| 09 | Protestar | sim |
| 10 | Desistência do protesto e baixar título | sim |
| 11 | Desistência do protesto e manter em carteira | sim |
| 12 | Alteração de juros de mora | sim |
| 13 | Dispensar cobrança de juros de mora | sim |
| 14 | Alteração de valor/percentual de multa | sim |
| 15 | Dispensar cobrança de multa | sim |
| 16 | Alteração de valor/data de desconto | não |
| 17 | Não conceder desconto | não |
| 19 | Prazo limite de recebimento — alterar | sim |
| 20 | Prazo limite de recebimento — dispensar | sim |
| 23 | Alterar dados do pagador | sim |
| 31 | Alterações de outros dados | sim |
| 45 | Negativação sem protesto | não |
| 46 | Cancelar/excluir negativação | não |
| 47 | Alteração do valor nominal do título | não |

### 3.9 Espécie do título (P 107–108)

`01` CH cheque · `02` DM duplicata mercantil · `03` DMI duplicata mercantil p/ indicação · `04` DS duplicata de serviço · `05` DSI duplicata de serviço p/ indicação · `06` DR duplicata rural · `07` LC letra de câmbio · `08` NCC nota de crédito comercial · `09` NCE nota de crédito à exportação · `10` NCI nota de crédito industrial · `11` NCR nota de crédito rural · `12` NP nota promissória · `13` NPR nota promissória rural · `14` TM triplicata mercantil · `15` TS triplicata de serviço · `16` NS nota de seguro · `17` RC recibo · `18` FAT fatura · `19` ND nota de débito · `20` AP apólice de seguro · `21` ME mensalidade escolar · `22` PC parcela de consórcio · `23` NF nota fiscal · `24` DD documento de dívida · `25` cédula de produto rural · `31` cartão de crédito · `32` BDP boleto de proposta · `99` outros.

(O ACBr não tem `25` nem `31`; sigla desconhecida vira `99`.)

## 4. Retorno

Estrutura: `0` header de arquivo → `1` header de lote (operação `T`, layout do lote `044`) → por título **T + U** (e Y-50 quando há rateio; o ACBr também aceita um segmento W com motivo em 29–30, que a planilha não descreve) → `5` → `9`.

### 4.1 Header de arquivo (retorno)

Igual ao da remessa (3.1), com: 143 = `2`; 58 (DV do prefixo) vem `0`; 72 vem `0`; 33–52 em branco; 144–151 data e 152–157 hora de geração; 158–163 NSA do banco; 164–166 `081`.

### 4.2 Header de lote (retorno)

Igual ao 3.2, com: 9 = `T`; 14–16 = `044`; 34–53 = código do convênio da cooperativa (ou brancos); 59 = `0`; 104–183 não usados; 184–191 número remessa/retorno; 192–199 data de gravação; **200–207 data do crédito** (DDMMAAAA).

### 4.3 Segmento T

| De | Até | Tam | Tipo | Conteúdo |
|---|---|---|---|---|
| 1 | 3 | 3 | Num | `756` |
| 4 | 7 | 4 | Num | Lote |
| 8 | 8 | 1 | Num | `3` |
| 9 | 13 | 5 | Num | Nº sequencial no lote |
| 14 | 14 | 1 | Alfa | `T` |
| 15 | 15 | 1 | Alfa | Branco |
| 16 | 17 | 2 | Num | **Código de movimento de retorno (ocorrência)** — tabela 4.6 |
| 18 | 22 | 5 | Num | Prefixo da cooperativa |
| 23 | 23 | 1 | Num | DV do prefixo |
| 24 | 35 | 12 | Num | Conta corrente |
| 36 | 36 | 1 | Num | DV da conta |
| 37 | 37 | 1 | Num | DV Ag/Conta (branco) |
| 38 | 57 | 20 | Alfa | **Nosso número**: mesma composição do P (38–47 nosso número + DV com zeros à esquerda; 48–49 parcela; 50–51 modalidade; 52 tipo de formulário; 53–57 brancos). Planilha: vem **em branco se a emissão for do Sicoob** (confirmar — ver seção 6) |
| 58 | 58 | 1 | Num | Carteira |
| 59 | 73 | 15 | Alfa | **Número do documento** |
| 74 | 81 | 8 | Num | **Vencimento** DDMMAAAA |
| 82 | 96 | 13,2 | Num | **Valor nominal do título** |
| 97 | 99 | 3 | Num | Banco cobrador/recebedor (só quando liquidado em outro banco) |
| 100 | 104 | 5 | Num | Agência cobradora/recebedora |
| 105 | 105 | 1 | Num | DV da agência recebedora |
| 106 | 130 | 25 | Alfa | **Identificação do título na empresa** (o que foi enviado no P 196–220) |
| 131 | 132 | 2 | Num | Moeda (`09` real) |
| 133 | 133 | 1 | Num | Tipo inscrição do pagador `1`/`2` |
| 134 | 148 | 15 | Num | CPF/CNPJ do pagador |
| 149 | 188 | 40 | Alfa | Nome do pagador |
| 189 | 198 | 10 | Num | Nº do contrato |
| 199 | 213 | 13,2 | Num | **Valor da tarifa/custas** |
| 214 | 223 | 10 | Alfa | **Motivos da ocorrência**: até 5 códigos de 2 posições (214–215, 216–217, 218–219, 220–221, 222–223) — tabelas 4.7 |
| 224 | 240 | 17 | Alfa | Brancos |

Soma: 3+4+1+5+1+1+2+5+1+12+1+1+20+1+15+8+15+3+5+1+25+2+1+15+40+10+15+10+17 = **240**.

### 4.4 Segmento U

| De | Até | Tam | Tipo | Conteúdo |
|---|---|---|---|---|
| 1 | 17 | 17 | — | Controle (`756`, lote, `3`, sequencial, `U`, branco, código de movimento) |
| 18 | 32 | 13,2 | Num | **Juros / multa / encargos** (acréscimos, somados num campo só) |
| 33 | 47 | 13,2 | Num | **Desconto** concedido |
| 48 | 62 | 13,2 | Num | **Abatimento** concedido ou cancelado |
| 63 | 77 | 13,2 | Num | IOF |
| 78 | 92 | 13,2 | Num | **Valor pago** pelo pagador |
| 93 | 107 | 13,2 | Num | **Valor líquido** a creditar |
| 108 | 122 | 13,2 | Num | Outras despesas |
| 123 | 137 | 13,2 | Num | Outros créditos |
| 138 | 145 | 8 | Num | **Data da ocorrência** DDMMAAAA |
| 146 | 153 | 8 | Num | **Data do crédito** DDMMAAAA |
| 154 | 157 | 4 | Alfa | Ocorrência do pagador (brancos) |
| 158 | 165 | 8 | Alfa | Data ocorrência do pagador `00000000` |
| 166 | 180 | 13,2 | Num | Valor ocorrência do pagador (zeros) |
| 181 | 210 | 30 | Alfa | Complemento (brancos) |
| 211 | 213 | 3 | Num | Banco correspondente (`756` se não contratado; `001` se contratado) |
| 214 | 233 | 20 | Num | Nosso número no banco correspondente |
| 234 | 240 | 7 | Alfa | Brancos |

Soma: 17+15×8+8+8+4+8+15+30+3+20+7 = **240**.

### 4.5 Trailers do retorno

Mesmo layout da remessa (3.7): trailer de lote com quantidade de registros (18–23) e totais por tipo de cobrança (simples 24–29 / 30–46; vinculada 47–52 / 53–69; caucionada 70–75 / 76–92; descontada 93–98 / 99–115); trailer de arquivo com lotes (18–23) e registros (24–29).

### 4.6 Códigos de movimento de retorno (T/U 16–17)

| Código | Significado (planilha Sicoob) | Tratamento sugerido |
|---|---|---|
| 02 | Entrada confirmada | registrar título como "registrado" |
| 03 | Entrada rejeitada | rejeitado; ler motivos T 214–223 |
| 04 | Transferência de carteira/entrada | informativo |
| 05 | Transferência de carteira/baixa | informativo (ACBr descreve como "liquidação sem registro" — divergente) |
| 06 | **Liquidação** | baixar o título (valor pago U 78–92, data ocorrência U 138–145, crédito U 146–153) |
| 07 | Confirmação de instrução de desconto | informativo |
| 08 | Confirmação de cancelamento do desconto | informativo |
| 09 | **Baixa** | título baixado sem pagamento (motivo: 09 banco, 10 cliente arquivo, 11 cliente on-line, 13 decurso de prazo, 14 protestado) |
| 11 | Títulos em carteira (em ser) | informativo |
| 12 | Confirmação de abatimento | informativo |
| 13 | Confirmação de cancelamento de abatimento | informativo |
| 14 | Confirmação de alteração de vencimento | atualizar vencimento |
| 15 | Franco de pagamento | informativo (ACBr: "liquidação em cartório" — divergente) |
| 17 | **Liquidação após baixa** ou de título não registrado | tratar como pagamento (pode ser título já baixado) |
| 19 | Confirmação de instrução de protesto | informativo |
| 20 | Confirmação de sustação/cancelamento de protesto | informativo |
| 23 | Remessa a cartório (aponte) | informativo |
| 24 | Retirada de cartório e manutenção em carteira | informativo |
| 25 | Protestado e baixado | baixa por protesto |
| 26 | **Instrução rejeitada** | ler motivos |
| 27 | Confirmação de alteração de outros dados | informativo |
| 28 | **Débito de tarifas/custas** | lançar tarifa (T 199–213; motivo indica qual) |
| 29 | Ocorrências do pagador | informativo |
| 30 | **Alteração de dados rejeitada** | ler motivos |
| 33 / 34 | Confirmação da alteração / do cancelamento do rateio de crédito | — |
| 35 | Confirmação do desagendamento do débito automático | — |
| 36 / 37 | Envio de e-mail/SMS confirmado / rejeitado | — |
| 38 / 39 | Confirmação de alteração / dispensa do prazo limite de recebimento | — |
| 40 / 41 | Confirmação da alteração do nº do título (beneficiário) / do nº de controle do participante | — |
| 42 / 43 | Confirmação da alteração dos dados do pagador / do sacador-avalista | — |
| 44 | Título pago com cheque devolvido | estornar baixa |
| 45 | Título pago com cheque compensado | — |
| 46 | Instrução para cancelar protesto confirmada | — |
| 47 | Instrução de protesto para fins falimentares confirmada | — |
| 48 | Confirmação de transferência de carteira/modalidade | — |
| 49 | Alteração de contrato de cobrança | — |
| 50 | Título pago com cheque pendente de liquidação | aguardar |
| 51 / 52 / 53 | Título DDA reconhecido / não reconhecido pelo pagador / recusado pela CIP | — |
| 54 | Confirmação da baixa/cancelamento de título negativado sem protesto | — |
| 55 / 56 | Confirmação de dispensa / de cobrança de multa | — |
| 57 | Confirmação de alteração de cobrança de juros | — |
| 58 | Confirmação de alteração de valor/data de desconto | — |
| 59 | Confirmação de alteração do beneficiário do título | — |
| 60 | Confirmação de dispensa de juros de mora | — |
| 80 | Confirmação da instrução de negativação | — |
| 85 | Confirmação de desistência de protesto | — |
| 86 | Confirmação de cancelamento do protesto | — |

O ACBr ainda mapeia `21`, `98` (protestado) e `99` (recusado), que a planilha não lista.

### 4.7 Motivos (T 214–223)

**Com movimento 06, 09 e 17 (liquidação/baixa — FEBRABAN C044)** — planilha Sicoob:

| Código | Significado |
|---|---|
| 02 | Por conta |
| 03 | Liquidação no guichê de caixa em dinheiro |
| 04 | Compensação eletrônica |
| 06 | Por meio eletrônico |
| 08 | Em cartório |
| 09 | Baixa comandada pelo banco |
| 10 | Baixa comandada pelo cliente — arquivo |
| 11 | Baixa comandada pelo cliente — on-line |
| 13 | Decurso de prazo — banco |
| 14 | Protestado |
| 30 | Liquidação no guichê de caixa em cheque |
| 32 | Liquidação no ATM |
| 36 | Liquidação no correspondente em cheque |
| 37 | Liquidação no correspondente em dinheiro |

(O ACBr tem ainda 01 por saldo, 05 compensação convencional, 07 após feriado local, 12 decurso de prazo cliente, 15 título excluído, 31, 33, 34, 35.)

**Com movimento 28 (tarifas/custas)** — planilha: `03` tarifa de desistência, `04` tarifa de protesto, `08` custas de protesto, `11` (a planilha escreve "forma de cadastramento do título inválido" — provável erro de cópia; FEBRABAN: custas de edital), `21` tarifa de gravação eletrônica (CRA). ACBr: tabela FEBRABAN 01–20 (01 extrato de posição, 02 manutenção de título vencido, 03 sustação, 04 protesto, 05 outras instruções, 06 outras ocorrências, 07 envio de duplicata, 08 custas de protesto, 09 custas de sustação, 10 cartório distribuidor, 11 edital, 12 devolução de título vencido, 13 registro cobrada na baixa/liquidação, 14 reapresentação automática, 15 rateio de crédito, 16 fax, 17 prorrogação de vencimento, 18 alteração de abatimento/desconto, 19 arquivo mensal, 20 emissão de boleto pré-emitido).

**Com movimento 02, 03, 26 e 30 (rejeições — FEBRABAN C047)**. A planilha cita explicitamente só: `28` código do desconto inválido, `29` desconto ≥ valor do título, `30` desconto a conceder não confere, `31` já existe desconto anterior, `39` pedido de protesto/negativação não permitido, `40` título com ordem de protesto/negativação emitida, `41` cancelamento/sustação sem instrução de protesto/negativação, `58` data da multa inválida, `79` data de juros de mora inválida, `80` data do desconto inválida. Os mais comuns da tabela FEBRABAN (usada pelo ACBr para o Sicoob):

| Código | Significado | Código | Significado |
|---|---|---|---|
| 01 | Código do banco inválido | 24 | Data da emissão inválida |
| 03 | Código do segmento inválido | 25 | Emissão posterior à data de entrada |
| 04 | Movimento não permitido para a carteira | 26 | Código de juros de mora inválido |
| 05 | Código de movimento inválido | 27 | Valor/taxa de juros inválido |
| 06 | Tipo/número de inscrição do beneficiário inválido | 33 | Valor do abatimento inválido |
| 07 | Agência/conta/DV inválido | 37 | Código para protesto inválido |
| 08 | Nosso número inválido | 38 | Prazo para protesto inválido |
| 09 | Nosso número duplicado | 44 | Código da moeda inválido |
| 10 | Carteira inválida | 45 | Nome do pagador não informado |
| 11 | Forma de cadastramento inválida | 46 | Tipo/número de inscrição do pagador inválido |
| 13 | Identificação da emissão inválida | 47 | Endereço do pagador não informado |
| 14 | Identificação da distribuição inválida | 48 | CEP inválido |
| 16 | Data de vencimento inválida | 51 | CEP incompatível com a UF |
| 17 | Vencimento anterior à emissão | 52 | UF inválida |
| 20 | Valor do título inválido | 57 | Código da multa inválido |
| 21 | Espécie do título inválida | 59 | Valor/percentual da multa inválido |
| 22 | Espécie não permitida para a carteira | 60 | Movimento para título não cadastrado |
| 23 | Aceite inválido | 63 | Entrada para título já cadastrado |
| | | 86 | Seu número inválido |

Os motivos são alfanuméricos (FEBRABAN tem `A1`…`B5`); o leitor deve guardar o texto de 2 posições, sem converter para número.

## 5. Regras de cálculo e de arquivo

### 5.1 DV do nosso número (planilha, item 3.13)

1. Montar a sequência de 21 dígitos: **cooperativa (4)** + **código do cliente com DV (10)** + **nosso número (7)**, tudo com zeros à esquerda.
2. Multiplicar da esquerda para a direita pelos pesos `3 1 9 7` repetidos (`319731973197319731973`) e somar.
3. `resto = soma mod 11`; **DV = 11 − resto**; se o resto for 0 ou 1, **DV = 0**.

Exemplo do manual: cooperativa `0001`, cliente `1-9` → `0000000019`, nosso número `21` → `000100000000190000021`; soma = 1×7 + 1×3 + 9×1 + 2×7 + 1×3 = 36; resto 3; DV = 8 → **21-8**. Conferido: cooperativa `3009`, cliente `13635`, nosso número `1` → soma 159, resto 5, DV **6**.

No arquivo: P 38–47 = nosso número (7) + DV, com zeros à esquerda até 10 posições (`0000000218`); no boleto aparece `21-8`; no código de barras entram 8 dígitos (nosso número 7 + DV).

Código de barras (campo livre, pos. 20–44): carteira (1) + cooperativa (4) + modalidade (2) + código do cliente (7) + nosso número com DV (8) + parcela (3, `001` se única). Fator de vencimento com nova base 22/02/2025 = 1000.

### 5.2 Nome do arquivo e NSA

- A planilha **não define nome de arquivo** para a remessa (o envio é pelo Sicoobnet Empresarial). Usar um nome próprio e único (ex.: `CB<DDMM><seq>.REM`, como fazem os ERPs) — confirmar com a cooperativa se há restrição de nome/extensão.
- **NSA** (header de arquivo 158–163): sequencial controlado pela empresa, +1 a cada arquivo gerado. **Número remessa/retorno** (header de lote 184–191): também controlado pela empresa; o ACBr grava o mesmo número nos dois campos. Guardar o último número por conta/convênio.

### 5.3 Formato

- 240 caracteres por linha, CRLF, ANSI (Windows-1252). Numéricos com zeros à esquerda; alfanuméricos alinhados à esquerda com brancos à direita.
- Datas DDMMAAAA (a planilha escreve "DD/MM/AAAA" na descrição da data de juros/multa, mas o campo tem 8 posições sem barras); data ausente = `00000000`.

## 6. Diferenças entre a planilha e o ACBr / pontos a confirmar

| # | Ponto | Planilha Sicoob | ACBr (`ACBrBancoSicoob.pas`) | Recomendação |
|---|---|---|---|---|
| 1 | Convênio no header de arquivo (33–52) | Brancos | `PadRight(Convenio, 20)` | Mandar brancos; conferir no arquivo real do desktop se ele preenche e se o Sicoob aceita. |
| 2 | Modalidade (P 50–51) | Da "Contracapa" (ex.: `01`) | `02` quando o cadastro está vazio | Sempre gravar a modalidade do contrato; nunca assumir `02`. |
| 3 | Tipo de formulário (P 52) | 1, 3, 4 ou 6 | Fixo `4` | Usar `4` (A4 sem envelopamento) salvo outro contrato. |
| 4 | Nosso número quando o Sicoob emite | Zeros em P 38–47 | Envia o nosso número calculado | Nosso caso é emissão pelo beneficiário (P 61 = `2`); confirmar no contrato. |
| 5 | Código de juros | 0, 1, 2 | Aceita também `3` ("isento API") | Só 0/1/2 no CNAB. |
| 6 | Valor dos juros (P 127–141) | Código 1 = R$/dia; código 2 = % ao mês | Grava `ValorMoraJuros × 100` nos dois casos | Para código 2, mandar a **taxa mensal** com 2 decimais; para código 1, o valor diário em R$. |
| 7 | Multa (R 66 / 75–89) | 1 valor fixo / 2 percentual | Usa `PercentualMulta` como valor também quando fixo | Mandar o valor certo conforme o código. |
| 8 | Data dos juros/multa | Deve ser **maior** que o vencimento; zeros = vencimento + 1 | Usa a data cadastrada ou zeros | Mandar vencimento + 1 (ou a data de carência) explícita. |
| 9 | Desconto 3 (R 42–65) | Previsto | Sempre zeros | Suportar se o ERP tiver 3 faixas. |
| 10 | Código de protesto `9` e movimentos 16, 17, 45, 46, 47 | Previstos | Não gera | Implementar conforme a necessidade. |
| 11 | Tipo inscrição `9` (outros) no Q | Só 1/2 | Gera `9` para "outras" | Só 1/2. |
| 12 | CEP no Q | 5 + 3 numéricos | `PadLeft(Sacado.CEP, 8, '0')` sem limpar o hífen | Sempre só dígitos. |
| 13 | Q 213–232 | Nosso número no banco correspondente | ACBr completa com `000` + brancos (sem efeito sem correspondente) | Brancos. |
| 14 | Segmento S | Planilha cita 4 segmentos por título | Sempre manda S (impressão 3) | Mandar S (mensagens 5–9) — ou testar se o Sicoob aceita sem S. |
| 15 | Nosso número no retorno | T 38–57, mesma composição do P (em branco se o Sicoob emite) | Lê `Copy(Linha, 40, 7)` (sem o DV) ou `Copy(40, 8)` com DV | Ler 38–47 inteiro, separar DV (última posição) e comparar com o nosso número gravado (7 + DV). |
| 16 | Data de crédito do header de lote | Header de lote 200–207 | Testa a linha 1 mas lê a posição 200 da linha 0 (header de arquivo) — bug | Ler do header de lote; no detalhe usar U 146–153. |
| 17 | Vencimento no retorno | DDMMAAAA | Lê só os 2 últimos dígitos do ano | Ler AAAA completo. |
| 18 | Ocorrências 05, 15, 20 | 05 transf. carteira/baixa; 15 franco de pagamento; 20 confirmação de sustação | Descrições "liquidação sem registro", "liquidação em cartório", "débito em conta" | Usar a planilha. |
| 19 | Versão do layout do lote | Remessa `040`, retorno `044` | `040` na remessa | Aceitar qualquer versão no leitor. |
| 20 | Juros × multa no retorno | U 18–32 traz os acréscimos somados | Idem (`ValorMoraJuros`) | Não há separação juros/multa no arquivo; se precisar, calcular pela regra do título. |

**A confirmar com um arquivo real** (remessa gerada pelo desktop e um retorno do Sicoob da mesma conta):

1. Se o header de arquivo leva o convênio em 33–52 e se o header de lote volta com o convênio em 34–53.
2. Formato exato de T 38–57 no retorno (nosso número com DV em 38–47? parcela/modalidade preenchidas?) e se vem em branco quando o Sicoob emite.
3. DV da cooperativa usado pelo cliente (o retorno manda `0`) e se o Sicoob rejeita DV diferente na remessa.
4. Se a remessa é aceita só com P + Q (sem R/S) e se o S é obrigatório.
5. Códigos de motivo efetivamente usados nas rejeições (03/26/30) e nas tarifas (28) — a planilha lista só parte.
6. Se a última linha do arquivo termina com CRLF e se acentos são aceitos.
7. Restrição de nome/extensão do arquivo no Sicoobnet e se o NSA precisa ser estritamente sequencial (rejeição de arquivo repetido).
8. Modalidade e carteira do contrato do cliente (a "Contracapa" exemplifica `1/01`).
