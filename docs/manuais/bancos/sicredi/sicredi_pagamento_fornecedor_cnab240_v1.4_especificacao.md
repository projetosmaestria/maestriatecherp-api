# Sicredi — Pagamento a Fornecedor — CNAB 240 (especificação técnica)

Fonte: *Manual para Empresas Associadas — Pagamento a Fornecedor — CNAB 240 FEBRABAN*, Banco Cooperativo Sicredi S.A., versão 1.4 (04/2024), 38 páginas.
Arquivo: `/Users/rodneyfarias/api/docs/manuais/bancos/sicredi/sicredi_pagamento_fornecedor_cnab240_v1.4_2024-04.pdf`.

Convenções deste documento:

- "p. N" = número da página do manual.
- Posições são 1-based e inclusivas (como no manual). Em JS: `linha.substring(ini - 1, fim)`.
- Tipo `N` = numérico (`9(n)` no manual); `A` = alfanumérico (`X(n)` no manual).
- **AMBÍGUO** marca pontos em que o manual é contraditório, incompleto ou ilegível. Nada foi inventado: quando o manual não diz, está escrito "não consta no manual".
- A coluna "Dec." traz as casas decimais. O manual só escreve `V2` explicitamente no Segmento O (valor total); para os demais campos de valor, ver a seção 1.9.

---

## 1. Regras gerais

### 1.1 Modalidades atendidas (p. 3)

- TED;
- Transferências entre contas correntes Sicredi;
- Ordem de Pagamento (somente até R$ 10 mil por operação);
- Pagamento de boletos Sicredi ou de outros bancos;
- Pagamento de faturas e tributos;
- PIX transferência (chave telefone, dados bancários, e-mail, chave aleatória e telefone — repetido assim no manual);
- PIX Copia e Cola ou QR Code;
- Pagamento de poupança via PIX dados bancários.

Canais: Internet Banking ou troca de arquivos (p. 3). Os limites de lotes por canal estão em 1.5.

### 1.2 Estrutura do arquivo (p. 4)

```
Header de arquivo        tipo 0  (1 por arquivo)
  Header de lote         tipo 1  ┐
  Registros de detalhe   tipo 3  │ repetido para cada lote
  Trailer de lote        tipo 5  ┘
Trailer de arquivo       tipo 9  (1 por arquivo)
Linha finalizadora (CRLF após o trailer de arquivo)
```

"Um único arquivo pode conter vários lotes de serviços distintos" (p. 4). Os tipos 2 (registros iniciais do lote) e 4 (registros finais do lote) aparecem só na explicação da ocorrência HJ (p. 35) e não têm layout neste manual.

### 1.3 Codificação e fim de linha (p. 4)

- ASCII (formato DOS/Windows).
- Cada registro tem **240 bytes** (p. 5 e rodapé de todos os layouts).
- Separador de registros: CRLF (`0D0A`). O manual exige que, **após a coluna 240 do trailer de arquivo, também haja um `0D0A`** ("Tape Mark"/"linha finalizadora"): "É como se após da última coluna 240 o Trailer fosse dado um ENTER para ir para próxima linha". Logo, o arquivo termina com `\r\n`.

### 1.4 Caracteres permitidos (p. 5)

O Sicredi "sugere" estes caracteres:

```
0 1 2 3 4 5 6 7 8 9
Espaço ! * - $ ( ) [ ] { } , . ; : / \ # % & @ + = ? _ A B C D E F G H I J K L M N O P Q R S T U V X Z W Y
Obs.: Se possível digitar sempre em letras maiúsculas.
```

- Só letras maiúsculas aparecem na lista (a ordem "V X Z W Y" é a do manual).
- Acentos e cedilha não constam da lista: remover acentos (não consta regra explícita de transliteração no manual).
- Exceção: chave PIX do tipo e-mail **sempre em letras minúsculas** (Nota G024, p. 30). Chave aleatória contém letras minúsculas hexadecimais no exemplo (p. 13 e p. 30).
- Campos que só aceitam números (ex.: conta corrente, CEP) não podem ter caracteres de separação (p. 5).
- **AMBÍGUO**: "Se possível ... maiúsculas" é sugestão, não regra; o exemplo da p. 13 mostra e-mail e chave aleatória em minúsculas.

### 1.5 Limites (p. 5)

| Item | Limite |
|---|---|
| Tamanho do registro | 240 bytes |
| Lotes por arquivo — canal Internet Banking | 30 |
| Lotes por arquivo — canal VAN (transmissão) | 70 |
| Movimentos por lote | 10.000 (limite) |
| Recomendação | gerar um único lote com vários pagamentos (um lote pode ter mais de 5 mil pagamentos) |
| Ordem de Pagamento | até R$ 10 mil por operação (p. 3) |
| Ocorrências por registro no retorno | até 5 códigos de 2 posições (G099, p. 31) |

### 1.6 Alinhamento e preenchimento (p. 5 e rodapé de cada layout)

- Numérico: alinhado à direita, zeros à esquerda.
- Alfanumérico: alinhado à esquerda, brancos à direita.
- "Seu número" (Nota G016): alinhado à esquerda com brancos à direita.
- Formato `9(05)V2`: 9 = numérico (X = alfa), (05) = quantidade de dígitos, V2 = casas decimais (legenda das p. 10, 23 etc.).

### 1.7 Nome do arquivo (p. 7)

Remessa, convênio de **3 dígitos**: `CCCDDMSS.REM`

| Parte | Significado |
|---|---|
| CCC | código do convênio da empresa no Sicredi |
| DD | dia da geração |
| M | mês da geração em 1 caractere: jan=1, fev=2, mar=3, abr=4, mai=5, jun=6, jul=7, ago=8, set=9, out=O, nov=N, dez=D |
| SS | sequência do arquivo no dia = quantidade de arquivos já enviados naquela data (1º = 00, 2º = 01, 3º = 02...) |
| REM | extensão da remessa |

Exemplos: `CCCDDM00.REM`, `CCCDDM01.REM`, `CCCDDM02.REM`...
Observação (quadro na p. 7): a empresa pode enviar mais de um arquivo por dia; as datas de pagamento dentro do arquivo podem ser aleatórias.
**AMBÍGUO**: o texto que define a sequência começa com "= Sequência do arquivo" sem a sigla (deveria ser "SS").

Remessa, convênio de **4 dígitos**: `CCCCDDSS.REM` — CCCC = convênio, DD = dia, SS = sequência (mesma regra). Não há o mês. Exemplos: `CCCCDD00.REM`, `CCCCDD01.Rem` (sic), `CCCCDD02.REM`...

Retorno (convênios de 3 e 4 dígitos): `CCCDDMMhhmm.RET` — CCC = convênio, DD = dia, MM = mês com 2 dígitos (01, 02...), hh = hora, mm = minuto, RET = retorno. O Sicredi gera **um retorno para cada remessa importada**, confirmando ou não os agendamentos.
**AMBÍGUO**: o padrão do retorno mostra só "CCC" mesmo para convênio de 4 dígitos. O leitor de retorno não deve depender do nome do arquivo; deve ler o header.

### 1.8 Datas, horários e ambiente de testes

- Datas no formato `DDMMAAAA`; hora `HHMMSS`; competência GPS `MMAAAA`.
- Regras de data constam só na ocorrência AP (p. 32): a data não pode ser zero, branco, fora do padrão ou não numérica; não pode ser **inferior à data base** (data da leitura/processamento do arquivo), nem igual à data base para "Crédito Administrativo"; o cancelamento tem prazo limite; a data de desconto não pode ser maior que o vencimento; há horário limite para consulta de saldo; há horário limite para TED e para títulos de outros bancos acima de 250 mil ("250K"); contas/tributos podem não aceitar pagamento na data.
- **Horários de corte: não constam no manual** (só a menção a "horário limite").
- **Ambiente de testes/homologação: não consta no manual.** O único exemplo de ambiente é a URL `pix-qrcode-h.sicredi.com.br` no exemplo de QR Code (p. 21).
- Arquivo duplicado: o Sicredi rejeita movimento com data e hora de gravação de outro já processado (ocorrência AA) e lote já processado (HA).

### 1.9 Casas decimais dos valores — **AMBÍGUO**

O manual escreve os campos de valor como `9(015)` / `9(018)` sem `V2` (exceto Segmento O, `9(013)V2`, 15 posições). O exemplo da p. 13 indica 2 casas decimais implícitas: cada Segmento A tem `Valor do Pagamento = 000000000000001` e o trailer do lote com 5 pagamentos traz `Somatória dos Valores = 000000000000000005` (0,01 × 5 = 0,05). Portanto: **todos os valores monetários com 2 decimais implícitos** (ex.: R$ 1.234,56 → `000000000123456`). O campo "Percentual sobre a Receita Bruta" do DARF Simples não tem decimais indicados (ver 2.11).

### 1.10 Sequenciais

- **Lote de serviço** (G007, p. 26): header de arquivo = `0000`; primeiro lote = `0001` (header de lote, detalhes e trailer do lote levam o mesmo número); cada novo lote +1; trailer de arquivo = `9999`.
- **Sequencial do registro no lote** (G012, p. 27): começa em `00001` no primeiro detalhe e soma 1 a cada registro (cada segmento conta: A=1, B=2...); reinicia em `00001` a cada lote.
- **NSA — número sequencial do arquivo** (G006, 2ª definição, p. 26): controlado pela empresa, +1 a cada header de arquivo. Por padrão o convênio está parametrizado para exigir a sequência; pode ser desligado pela agência.

---

## 2. Layout dos registros

### 2.1 Header de arquivo — tipo 0 (p. 8)

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão | Observação |
|---|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` | |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | `0000` | |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `0` | |
| 4 | Filler | 009 | 017 | 9 | A | | brancos | |
| 5 | Tipo de inscrição da empresa | 018 | 018 | 1 | N | | `1` = CPF / `2` = CNPJ | Nota G001 |
| 6 | Número de inscrição da empresa | 019 | 032 | 14 | N | | CNPJ ou CPF | zeros à esquerda |
| 7 | Código do convênio no banco | 033 | 036 | 4 | A | | Nota G002 | **AMBÍGUO**: ocorrência AF fala em posições 33 a 52 e HB/HC em 33 a 38 |
| 8 | Filler | 037 | 052 | 16 | A | | brancos | |
| 9 | Agência mantenedora da conta | 053 | 057 | 5 | N | | Nota G003 | |
| 10 | Dígito verificador da agência | 058 | 058 | 1 | A | | Nota G004 | |
| 11 | Número da conta corrente | 059 | 070 | 12 | N | | Nota G005 | |
| 12 | Dígito verificador da conta | 071 | 071 | 1 | A | | Nota G006 | |
| 13 | Dígito verificador agência/conta | 072 | 072 | 1 | A | | branco | |
| 14 | Nome da empresa | 073 | 102 | 30 | A | | obrigatório | |
| 15 | Nome do banco | 103 | 132 | 30 | A | | `SICREDI` | o exemplo da p. 13 usa `BANCO COOPERATIVO SICREDI S.A.` |
| 16 | Filler | 133 | 142 | 10 | A | | branco | |
| 17 | Código remessa/retorno | 143 | 143 | 1 | N | | `1` = remessa / `2` = retorno | HK: diferente de 1 na remessa pode ser recusado |
| 18 | Data de geração do arquivo | 144 | 151 | 8 | N | | DDMMAAAA | |
| 19 | Hora de geração do arquivo | 152 | 157 | 6 | N | | HHMMSS | **no retorno vem em branco** |
| 20 | Número sequencial do arquivo (NSA) | 158 | 163 | 6 | N | | Nota "G007" no layout | **AMBÍGUO**: a nota correta é a 2ª G006 (NSA); G007 é lote de serviço |
| 21 | Número da versão do layout | 164 | 166 | 3 | N | | "livre desde que tenha 3 dígitos numéricos" | **AMBÍGUO**: a ocorrência HL (p. 35) diz para conferir se está informado fixo `089`. Recomenda-se `089` |
| 22 | Densidade de gravação | 167 | 171 | 5 | N | | "livre desde que tenha 5 dígitos numéricos" | |
| 23 | Uso reservado do banco | 172 | 191 | 20 | A | | brancos | |
| 24 | Uso reservado da empresa | 192 | 211 | 20 | A | | opcional | |
| 25 | Filler | 212 | 240 | 29 | A | | brancos | |

### 2.2 Header de lote — tipo 1 (p. 9)

O manual tem **um único layout** de header de lote para todos os tipos de lote (crédito/TED/OP/PIX, boleto, tributos com e sem código de barras, PIX QR Code). O que muda é o tipo de serviço, a forma de lançamento e a versão do lote.

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão | Observação |
|---|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` | |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | Nota G007 (`0001`, `0002`...) | |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `1` | |
| 4 | Tipo da operação | 009 | 009 | 1 | A | | `C` | ocorrência AB: fixo C |
| 5 | Tipo de serviço | 010 | 011 | 2 | N | | Nota G008 | no retorno de boletos vem `01` (ver 3.1) |
| 6 | Forma de lançamento | 012 | 013 | 2 | N | | Nota G009 | |
| 7 | Número da versão do lote | 014 | 016 | 3 | N | | "livre desde que tenha 3 dígitos numéricos" | **AMBÍGUO**: HL (p. 35) diz que a versão define a estrutura lida: PAGFOR `045`, pagamento de títulos `040`, tributos `012`. Os exemplos do manual usam `042` (p. 4, lotes 20/01, 20/41 e 22/11) e `012` (p. 13, lote 20/45). Confirmar com o Sicredi |
| 8 | Filler | 017 | 017 | 1 | A | | branco | |
| 9 | Tipo de inscrição da empresa | 018 | 018 | 1 | N | | `1` = CPF / `2` = CNPJ | Nota G001 |
| 10 | Número de inscrição da empresa | 019 | 032 | 14 | N | | CNPJ ou CPF | |
| 11 | Código do convênio no banco | 033 | 036 | 4 | A | | Nota G002 | |
| 12 | Filler | 037 | 052 | 16 | A | | branco | |
| 13 | Agência mantenedora da conta | 053 | 057 | 5 | N | | Nota G003 | |
| 14 | Dígito verificador da agência | 058 | 058 | 1 | A | | Nota G004 | |
| 15 | Número da conta corrente | 059 | 070 | 12 | N | | Nota G005 | |
| 16 | Dígito verificador da conta | 071 | 071 | 1 | N | | Nota G006 | **AMBÍGUO**: aqui `9(001)`, no header de arquivo `X(001)` |
| 17 | Dígito verificador agência/conta | 072 | 072 | 1 | A | | branco | |
| 18 | Nome da empresa | 073 | 102 | 30 | A | | obrigatório | |
| 19 | Informação 1 — mensagem | 103 | 142 | 40 | A | | Nota G011 | |
| 20 | Endereço | 143 | 172 | 30 | A | | opcional | |
| 21 | Número | 173 | 177 | 5 | N | | opcional | |
| 22 | Complemento do endereço | 178 | 192 | 15 | A | | opcional | |
| 23 | Cidade | 193 | 212 | 20 | A | | opcional | |
| 24 | CEP | 213 | 217 | 5 | N | | opcional | |
| 25 | Complemento do CEP | 218 | 220 | 3 | N | | opcional | |
| 26 | UF | 221 | 222 | 2 | A | | opcional | |
| 27 | Filler | 223 | 230 | 8 | A | | brancos | **AMBÍGUO**: a ocorrência AB (p. 31) diz "posições 223 a 224 do header de lote deverá conter o parâmetro fixo '01'" |
| 28 | Ocorrências para o retorno | 231 | 240 | 10 | A | | Nota G099 | brancos na remessa |

Combinações de tipo de serviço × forma de lançamento × segmentos: seção 3.1.

### 2.3 Segmento A — tipo 3 (p. 10)

Uso: crédito em conta, OP, TED e PIX transferência. Obrigatório na remessa e no retorno.

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão | Observação |
|---|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` | |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | Nota G007 | |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `3` | |
| 4 | Nº sequencial do registro no lote | 009 | 013 | 5 | N | | Nota G012 | |
| 5 | Código do segmento | 014 | 014 | 1 | A | | `A` | |
| 6 | Tipo de movimento | 015 | 015 | 1 | N | | `0` = inclusão / `9` = exclusão | o layout cita "Nota G001"; a nota correta é G013 |
| 7 | Código da instrução para movimento | 016 | 017 | 2 | N | | `00` = inclusão / `99` = exclusão | o layout cita "Nota G001"; a nota correta é G014 |
| 8 | Código da câmara de compensação | 018 | 020 | 3 | N | | `000` crédito em conta / `018` TED / `009` PIX | Nota G015 (também `888` TED por ISPB e `000` OP) |
| 9 | Banco favorecido | 021 | 023 | 3 | N | | obrigatório | |
| 10 | Agência favorecido | 024 | 028 | 5 | N | | obrigatório | |
| 11 | DV da agência | 029 | 029 | 1 | A | | opcional | G004: no Seg. A é opcional |
| 12 | Conta corrente do favorecido | 030 | 041 | 12 | N | | obrigatório | |
| 13 | DV da conta corrente | 042 | 042 | 1 | A | | obrigatório | G006: banco com DV de 2 posições → informar a 1ª |
| 14 | DV agência/conta | 043 | 043 | 1 | A | | opcional | |
| 15 | Nome do favorecido | 044 | 073 | 30 | A | | obrigatório | |
| 16 | Nº do documento cliente (seu número) | 074 | 093 | 20 | A | | Nota G016 | alinhado à esquerda |
| 17 | Data do pagamento | 094 | 101 | 8 | N | | DDMMAAAA | |
| 18 | Tipo da moeda | 102 | 104 | 3 | A | | `BRL` | |
| 19 | Quantidade de moeda | 105 | 119 | 15 | N | | zeros | |
| 20 | Valor do pagamento | 120 | 134 | 15 | N | 2 | obrigatório | decimais: ver 1.9 |
| 21 | Nº do documento banco | 135 | 154 | 20 | A | | brancos | |
| 22 | Data real do pagamento (retorno) | 155 | 162 | 8 | N | | DDMMAAAA | na remessa: não diz; usar zeros. **AMBÍGUO** |
| 23 | Valor real do pagamento | 163 | 177 | 15 | N | 2 | zeros | preenchido no retorno (ver seção 4) |
| 24 | Informação 2 — mensagem | 178 | 217 | 40 | A | | Nota G011 | |
| 25 | Filler | 218 | 219 | 2 | A | | Nota G017 | finalidade DOC — descontinuado; deixar em branco |
| 26 | Finalidade de TED | 220 | 224 | 5 | A | | Nota G018 | |
| 27 | Código finalidade complementar | 225 | 226 | 2 | A | | Nota G019 | |
| 28 | Filler | 227 | 229 | 3 | A | | brancos | |
| 29 | Emissão de aviso ao favorecido | 230 | 230 | 1 | A | | zero (`0`) | AS: `0` = não emite aviso |
| 30 | Ocorrências para o retorno | 231 | 240 | 10 | A | | Nota G099 | |

Nota da p. 10: "\*\* Para Chave PIX de Telefone, CPF, Email, Chave Aleatória deve ser informado '0'." **AMBÍGUO**: a nota não diz em qual campo. Pelo histórico de versões (v1.1: "Inclusão da Informação sobre o DV no segmento A para PIX"), refere-se aos dígitos verificadores do Segmento A; e a p. 13 diz que banco, agência, conta e CPF/CNPJ não são validados para chaves 1, 2 e 4 e podem ser preenchidos com zeros. No exemplo da p. 13 todos os Segmentos A de PIX trazem banco 748, agência 00116 e conta preenchidos.

### 2.4 Segmento B — tipo 3 (crédito em conta, OP, TED) (p. 11)

Obrigatório na remessa e no retorno.

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão | Observação |
|---|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` | |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | Nota G007 | |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `3` | |
| 4 | Nº sequencial do registro no lote | 009 | 013 | 5 | N | | Nota G012 | |
| 5 | Código do segmento | 014 | 014 | 1 | A | | `B` | |
| 6 | Filler | 015 | 017 | 3 | A | | brancos | |
| 7 | Tipo de inscrição do favorecido | 018 | 018 | 1 | N | | `1` = CPF / `2` = CNPJ | Nota G001 |
| 8 | CNPJ/CPF do favorecido | 019 | 032 | 14 | N | | CNPJ ou CPF | |
| 9 | Logradouro do favorecido | 033 | 062 | 30 | A | | opcional | |
| 10 | Número do local | 063 | 067 | 5 | N | | opcional | |
| 11 | Complemento | 068 | 082 | 15 | A | | opcional | |
| 12 | Bairro | 083 | 097 | 15 | A | | opcional | |
| 13 | Cidade | 098 | 117 | 20 | A | | opcional | |
| 14 | CEP | 118 | 125 | 8 | N | | opcional | **AMBÍGUO**: a ocorrência AX fala em CEP 118–123 e complemento 123–125; G023 traz CEP 118–122 + complemento 123–125. Usar os 8 dígitos do CEP em 118–125 |
| 15 | Estado (UF) | 126 | 127 | 2 | A | | opcional | |
| 16 | Data de vencimento | 128 | 135 | 8 | N | | zeros ou DDMMAAAA | |
| 17 | Valor do documento | 136 | 150 | 15 | N | 2 | zeros ou o valor | |
| 18 | Valor do abatimento | 151 | 165 | 15 | N | 2 | zeros | |
| 19 | Valor do desconto | 166 | 180 | 15 | N | 2 | zeros | |
| 20 | Valor da mora | 181 | 195 | 15 | N | 2 | zeros | |
| 21 | Valor da multa | 196 | 210 | 15 | N | 2 | zeros | |
| 22 | Código/documento do favorecido | 211 | 225 | 15 | N | | brancos | **AMBÍGUO**: tipo `9(015)` com conteúdo "Brancos" |
| 23 | Aviso ao favorecido | 226 | 226 | 1 | A | | `0` | AS: `0` = não emite aviso |
| 24 | Uso exclusivo SIAPE | 227 | 232 | 6 | N | | brancos | **AMBÍGUO**: `9(006)` com "Brancos"; o exemplo da p. 4 mostra zeros nessa região |
| 25 | Emissão de aviso ao favorecido | 233 | 240 | 8 | N | | brancos | **AMBÍGUO**: `9(008)` com "Brancos"; o nome do campo também não condiz com a posição (no padrão FEBRABAN 231–240 seriam ocorrências) |

Observação: o Segmento B não tem campo de ocorrências próprio neste layout.

### 2.5 Segmento B — PIX transferência — tipo 3 (p. 12, 13, 30)

Usado no lote 20/45 (PIX transferência), sempre depois do Segmento A correspondente.

Parte comum:

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão | Observação |
|---|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` | |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | Nota G007 | |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `3` | |
| 4 | Nº sequencial do registro no lote | 009 | 013 | 5 | N | | Nota G012 | |
| 5 | Código do segmento | 014 | 014 | 1 | A | | `B` | |
| 6 | Tipo de identificação da chave PIX | 015 | 016 | 2 | A | | Nota G022 (`01`–`05`) | |
| 7 | Filler | 017 | 017 | 1 | A | | branco | |
| 8 | Tipo de inscrição do favorecido | 018 | 018 | 1 | N | | `0` = não informado / `1` = CPF / `2` = CNPJ | Nota G001 |
| 9 | CNPJ/CPF do favorecido | 019 | 032 | 14 | N | | CNPJ, CPF ou zeros conforme a chave | para chave 03 é a própria chave |
| 10 | Informação 10 | 033 | 062 | 30 | A | | livre — Nota G023 (na verdade G022 "Informação 10") | PIX: TXID (opcional) |
| 11 | Informações complementares | 063 | 232 | 170 | A | | conforme o tipo de chave (abaixo) | **AMBÍGUO**: o layout escreve `X(065)` para 063–232 (170 posições) |
| 12 | Filler | 233 | 240 | 8 | A | | brancos | |

Detalhe de 063–232 para chave telefone (01), e-mail (02), aleatória (04) — e também CPF/CNPJ (03):

| Campo | Ini | Fim | Tam | Tipo | Conteúdo |
|---|---|---|---|---|---|
| Informação 11 | 063 | 127 | 65 | A | livre — Nota G023 — recomendado deixar em branco |
| Chave PIX | 128 | 226 | 99 | A | Nota G024. Para chave 03 (CPF/CNPJ): **em branco** (a chave é a de 019–032) |
| Uso reservado do banco | 227 | 232 | 6 | A | brancos |

Detalhe de 063–232 para chave dados bancários (05):

| Campo | Ini | Fim | Tam | Tipo | Conteúdo |
|---|---|---|---|---|---|
| Informação 11 | 063 | 067 | 5 | A | livre — recomendado deixar em branco |
| Chave PIX (dados bancários) | 068 | 091 | 24 | A | Nota G024: CPF/CNPJ do favorecido (14, zeros à esquerda) + ISPB do banco do favorecido (8) + tipo de conta (2) |
| Uso reservado do banco | 092 | 232 | 141 | A | brancos |

Formato de 068–091 (p. 13 e p. 30): `00099999999999` `01181521` `01` → CPF/CNPJ (14) + ISPB (8; exemplo 01181521 = Sicredi) + tipo de conta (`01` conta corrente, `02` pagamentos, `03` poupança).

Formatos da chave em 128–226 (G024, p. 30):

| Tipo | Formato | Regra |
|---|---|---|
| Telefone | `+XXXXXXXXXXXXX` | começa com "+", código do país, DDD e celular com 9 dígitos (exemplo p. 13: `+55DD999999999`) |
| E-mail | `xxxxxxxx@xxxxxxx.xxx(.xx)` | contém "@", máximo 77 caracteres, **sempre minúsculas** |
| Chave aleatória | `XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX` | hexadecimal de 32 posições em 5 blocos separados por "-", informar com os traços (36 posições) |

Validação do lote PIX 20/45 (p. 13):

- Chaves 01, 02, 04: validados só o tipo de chave (Seg. B 15–16; o manual escreve "15 até 17") e a chave (Seg. B "128 até 232", "informação 12"). Banco, agência, conta e CPF/CNPJ do favorecido **não são validados**; podem vir preenchidos ou com zeros.
- Chave 03 (CPF/CNPJ): validados o tipo de chave e o Seg. B 18–32. A chave em 128–226 não é validada: se houver um CPF/CNPJ em 128 e outro em 19–32, **vale o de 19–32**.
- Chave 05 (dados bancários): validados Seg. A banco (21–23), agência ("24 até 29"), conta ("30 até 42"), Seg. B CPF/CNPJ (18–32) e Seg. B 68–91 (CPF/CNPJ + ISPB + tipo de conta). Contas Sicredi com mais de 6 dígitos (Woop, Plataforma) e poupança devem ser pagas por PIX dados bancários (p. 3 e p. 6).
- **AMBÍGUO** (p. 30): a Nota G024 numera as chaves como "01 – Telefone / 02 – E-mail / 03 – Aleatória" e diz posição "128–232", contrariando G022 (03 = CPF/CNPJ, 04 = aleatória) e o layout (128–226 + reservado 227–232). Prevalecem G022 e o layout da p. 12, confirmados pelo exemplo da p. 13 (`B04` com chave aleatória).

### 2.6 Segmento J — boleto — tipo 3 (p. 14)

Pagamento de títulos de cobrança (Sicredi e outros bancos). Obrigatório na remessa e no retorno, sempre seguido do J-52.

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão | Observação |
|---|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` | |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | Nota G007 | |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `3` | |
| 4 | Nº sequencial do registro no lote | 009 | 013 | 5 | N | | Nota G012 | |
| 5 | Código do segmento | 014 | 014 | 1 | A | | `J` | |
| 6 | Tipo de movimento | 015 | 015 | 1 | N | | `0` inclusão / `9` exclusão | G013 |
| 7 | Código de instrução para movimento | 016 | 017 | 2 | N | | `00` inclusão / `99` exclusão | G014 |
| 8 | Código de barras | 018 | 061 | 44 | A | | Nota G020 | os 44 dígitos do código de barras (não a linha digitável) |
| 9 | Nome do beneficiário | 062 | 091 | 30 | A | | obrigatório | |
| 10 | Data do vencimento | 092 | 099 | 8 | N | | DDMMAAAA | |
| 11 | Valor nominal do título | 100 | 114 | 15 | N | 2 | obrigatório | |
| 12 | Valor desconto + abatimento | 115 | 129 | 15 | N | 2 | obrigatório | zeros se não houver |
| 13 | Valor multa + juros | 130 | 144 | 15 | N | 2 | obrigatório | zeros se não houver |
| 14 | Data do pagamento | 145 | 152 | 8 | N | | DDMMAAAA | |
| 15 | Valor do pagamento | 153 | 167 | 15 | N | 2 | obrigatório | |
| 16 | Quantidade de moeda | 168 | 182 | 15 | N | | zeros | |
| 17 | Nº do documento cliente | 183 | 202 | 20 | A | | opcional | seu número |
| 18 | Nº do documento banco | 203 | 222 | 20 | A | | brancos | |
| 19 | Código da moeda | 223 | 224 | 2 | N | | `09` | |
| 20 | Filler | 225 | 230 | 6 | A | | brancos | |
| 21 | Ocorrências para o retorno | 231 | 240 | 10 | A | | Nota G099 | |

### 2.7 Segmento J-52 — boleto — tipo 3 (p. 15)

"É obrigatório a utilização do segmento J-52 na liquidação de todos os boletos." Vem logo após o J do mesmo boleto.

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão | Observação |
|---|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` | |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | Nota G007 | |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `3` | |
| 4 | Nº sequencial do registro no lote | 009 | 013 | 5 | N | | Nota G012 | |
| 5 | Código do segmento | 014 | 014 | 1 | A | | `J` | |
| 6 | Filler | 015 | 015 | 1 | A | | brancos | |
| 7 | Código de movimento remessa | 016 | 017 | 2 | N | | `00` | o layout cita "Nota G012"; **AMBÍGUO** (G021 é o domínio de movimento de cobrança, que não tem `00`) |
| 8 | Identificação do registro | 018 | 019 | 2 | N | | `52` | YB se diferente |
| 9 | Pagador — tipo de inscrição | 020 | 020 | 1 | N | | `1` = CPF / `2` = CNPJ | |
| 10 | Pagador — CPF/CNPJ | 021 | 035 | 15 | N | | CPF/CNPJ do pagador | zeros à esquerda |
| 11 | Pagador — nome | 036 | 075 | 40 | A | | obrigatório | |
| 12 | Beneficiário — tipo de inscrição | 076 | 076 | 1 | N | | `1` = CPF / `2` = CNPJ | |
| 13 | Beneficiário — CPF/CNPJ | 077 | 091 | 15 | N | | CPF/CNPJ do beneficiário | |
| 14 | Beneficiário — nome | 092 | 131 | 40 | A | | obrigatório | |
| 15 | Sacador/avalista — tipo de inscrição | 132 | 132 | 1 | N | | `0` = sem sacador / `1` = CPF / `2` = CNPJ | |
| 16 | Sacador/avalista — CPF/CNPJ | 133 | 147 | 15 | N | | CPF/CNPJ do avalista | sem avalista: zeros |
| 17 | Sacador/avalista — nome | 148 | 187 | 40 | A | | obrigatório; sem avalista, brancos | |
| 18 | Filler | 188 | 240 | 53 | A | | brancos | o J-52 não tem campo de ocorrências |

Observação (p. 15): CNPJ e nome do pagador e do beneficiário devem ser os **do boleto emitido pelo cedente**. Para automatizar, o Sicredi oferece o produto "Varredura de DDA". A falta do J-52 gera a ocorrência AO.

### 2.8 Segmento O — contas e tributos com código de barras — tipo 3 (p. 16)

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão | Observação |
|---|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` | |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | Nota G007 | |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `3` | |
| 4 | Nº sequencial do registro no lote | 009 | 013 | 5 | N | | Nota G012 | |
| 5 | Código do segmento | 014 | 014 | 1 | A | | `O` | |
| 6 | Tipo de movimento | 015 | 015 | 1 | N | | `0` / `9` | G013 |
| 7 | Código da instrução para movimento | 016 | 017 | 2 | N | | `00` / `99` | G014 |
| 8 | Código de barras | 018 | 061 | 44 | A | | Nota G025 | |
| 9 | Nome concessionária / órgão público | 062 | 091 | 30 | A | | obrigatório | |
| 10 | Data de vencimento | 092 | 099 | 8 | N | | DDMMAAAA | |
| 11 | Data do pagamento | 100 | 107 | 8 | N | | DDMMAAAA | |
| 12 | Valor total do pagamento | 108 | 122 | 15 | N | 2 | `9(013)V2`, obrigatório | |
| 13 | Nº do documento cliente | 123 | 142 | 20 | A | | opcional | |
| 14 | Nº do documento banco | 143 | 162 | 20 | A | | brancos | |
| 15 | Filler | 163 | 230 | 68 | A | | brancos | |
| 16 | Ocorrências para o retorno | 231 | 240 | 10 | A | | Nota G099 | |

### 2.9 Segmento N — tributos sem código de barras — tipo 3 (p. 17)

Parte comum:

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão | Observação |
|---|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` | |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | Nota G007 | |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `3` | |
| 4 | Nº sequencial do registro no lote | 009 | 013 | 5 | N | | Nota G012 | |
| 5 | Código do segmento | 014 | 014 | 1 | A | | `N` | |
| 6 | Tipo de movimento | 015 | 015 | 1 | N | | `0` / `9` | G013 |
| 7 | Código da instrução para movimento | 016 | 017 | 2 | N | | `00` / `99` | G014 |
| 8 | Nº do documento cliente | 018 | 037 | 20 | A | | Nota G016 | |
| 9 | Nº do documento banco | 038 | 057 | 20 | A | | brancos | |
| 10 | Nome do contribuinte | 058 | 087 | 30 | A | | obrigatório | |
| 11 | Data do pagamento | 088 | 095 | 8 | N | | DDMMAAAA | |
| 12 | Valor total do pagamento | 096 | 110 | 15 | N | 2 | obrigatório | |
| 13 | Informações complementares do tributo | 111 | 230 | 120 | — | | conforme N1/N2/N3 | |
| 14 | Ocorrências para o retorno | 231 | 240 | 10 | A | | Nota G099 | |

**AMBÍGUO** (p. 6): a tabela de segmentos associa GPS (17) a "N2" e DARF Simples (18) a "N3", mas os subtítulos das p. 17–18 numeram N1 = GPS, N2 = DARF normal, N3 = DARF Simples. O código de identificação do tributo (133–134) é que diferencia: `17` GPS, `16` DARF normal, `18` DARF Simples.

#### 2.10 N1 — GPS (forma 17) (p. 17)

| Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo | Observação |
|---|---|---|---|---|---|---|---|
| Código da receita do tributo | 111 | 114 | 4 | N | | Nota N001 | |
| Filler | 115 | 116 | 2 | A | | branco | AJ: verificar se 111–116 não está zerado |
| Tipo de identificação do contribuinte | 117 | 118 | 2 | N | | Nota N002 | |
| Identificação do contribuinte | 119 | 132 | 14 | N | | Nota N003 | |
| Código de identificação do tributo | 133 | 134 | 2 | A | | `17` | |
| Mês e ano de competência | 135 | 140 | 6 | N | | MMAAAA | |
| Valor previsto do pagamento do INSS | 141 | 155 | 15 | N | 2 | obrigatório | |
| Valor de outras entidades | 156 | 170 | 15 | N | 2 | zeros | |
| Atualização monetária | 171 | 185 | 15 | N | 2 | zeros | |
| Filler | 186 | 230 | 45 | A | | brancos | |

Observação: é vedada GPS de valor total inferior ao mínimo da Resolução INSS/PR vigente.

#### 2.11 N2 — DARF normal (forma 16) (p. 18)

| Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo |
|---|---|---|---|---|---|---|
| Código da receita do tributo | 111 | 114 | 4 | N | | Nota N001 |
| Filler | 115 | 116 | 2 | A | | branco |
| Tipo de identificação do contribuinte | 117 | 118 | 2 | N | | Nota N002 |
| Identificação do contribuinte | 119 | 132 | 14 | N | | Nota N003 |
| Código de identificação do tributo | 133 | 134 | 2 | A | | `16` |
| Período de apuração | 135 | 142 | 8 | N | | DDMMAAAA |
| Número de referência | 143 | 159 | 17 | N | | obrigatório (YB se ausente) |
| Valor principal | 160 | 174 | 15 | N | 2 | obrigatório |
| Valor da multa | 175 | 189 | 15 | N | 2 | obrigatório |
| Valor dos juros / encargos | 190 | 204 | 15 | N | 2 | obrigatório |
| Data de vencimento | 205 | 212 | 8 | N | | DDMMAAAA |
| Filler | 213 | 230 | 18 | A | | brancos |

#### 2.12 N3 — DARF Simples (forma 18) (p. 18)

Transcrito exatamente como no manual — **AMBÍGUO**: os tamanhos declarados não batem com as posições em quatro campos.

| Campo | Ini | Fim | Tam pelas posições | Formato no manual | Conteúdo |
|---|---|---|---|---|---|
| Código da receita do tributo | 111 | 114 | 4 | 9(004) | `6106` |
| Filler | 115 | 116 | 2 | X(002) | branco |
| Tipo de identificação do contribuinte | 117 | 118 | 2 | 9(002) | Nota N002 |
| Identificação do contribuinte | 119 | 132 | 14 | 9(014) | Nota N003 |
| Código de identificação do tributo | 133 | 134 | 2 | X(002) | `18` |
| Período de apuração | 135 | 142 | 8 | 9(008) | DDMMAAAA |
| Valor da receita bruta acumulada | 143 | 157 | **15** | 9(017) ✗ | obrigatório |
| Percentual sobre a receita bruta | 158 | 164 | **7** | 9(015) ✗ | obrigatório (decimais não informados) |
| Valor principal | 165 | 179 | 15 | 9(015) | obrigatório |
| Valor da multa | 180 | 194 | 15 | 9(015) | obrigatório |
| Valor dos juros/encargos | 195 | 209 | **15** | 9(008) ✗ | obrigatório |
| Filler | 210 | 230 | **21** | X(018) ✗ | brancos |

Sugestão para o gerador: seguir as posições (que somam 120 em 111–230) e confirmar com o Sicredi o formato do percentual (o padrão FEBRABAN usa 9(05)V2 em 7 posições, mas isso não está no manual).

### 2.13 Segmento J — PIX QR Code — tipo 3 (p. 19)

Lote próprio (tipo de serviço `03`, forma `47`), com J + J-52 por pagamento. "Será liberado apenas a partir de 19/04/2024".

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão |
|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | Nota G007 |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `3` |
| 4 | Nº sequencial do registro no lote | 009 | 013 | 5 | N | | Nota G012 |
| 5 | Código do segmento | 014 | 014 | 1 | A | | `J` |
| 6 | Tipo de movimento | 015 | 015 | 1 | N | | `0` / `9` (G013) |
| 7 | Código de instrução para movimento | 016 | 017 | 2 | N | | `00` / `99` (G014) |
| 8 | Código de barras | 018 | 061 | 44 | A | | pode ser sequência de zeros ou branco |
| 9 | Nome do beneficiário | 062 | 091 | 30 | A | | obrigatório |
| 10 | Data do vencimento | 092 | 099 | 8 | N | | DDMMAAAA |
| 11 | Valor nominal do título | 100 | 114 | 15 | N | 2 | obrigatório; valor da guia sem juros, multa, desconto ou abatimento |
| 12 | Valor desconto + abatimento | 115 | 129 | 15 | N | 2 | obrigatório; zeros se não houver |
| 13 | Valor multa + juros | 130 | 144 | 15 | N | 2 | obrigatório; zeros se não houver |
| 14 | Data do pagamento | 145 | 152 | 8 | N | | DDMMAAAA |
| 15 | Valor do pagamento | 153 | 167 | 15 | N | 2 | obrigatório; valor final |
| 16 | Quantidade de moeda | 168 | 182 | 15 | N | | zeros |
| 17 | Nº do documento cliente | 183 | 202 | 20 | A | | opcional |
| 18 | Nº do documento banco | 203 | 222 | 20 | A | | brancos |
| 19 | Código da moeda | 223 | 224 | 2 | N | | `09` |
| 20 | Filler | 225 | 230 | 6 | A | | brancos |
| 21 | Ocorrências para o retorno | 231 | 240 | 10 | A | | Nota G099 |

### 2.14 Segmento J-52 — PIX QR Code — tipo 3 (p. 20)

Obrigatório no pagamento QR Code.

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão | Observação |
|---|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` | |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | Nota G007 | |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `3` | |
| 4 | Nº sequencial do registro no lote | 009 | 013 | 5 | N | | Nota G012 | |
| 5 | Código do segmento | 014 | 014 | 1 | A | | `J` | |
| 6 | Filler | 015 | 015 | 1 | A | | brancos | |
| 7 | Código de movimento remessa | 016 | 017 | 2 | N | | `00` | |
| 8 | Identificação do registro | 018 | 019 | 2 | N | | `52` | |
| 9 | Devedor — tipo de inscrição | 020 | 020 | 1 | N | | `1` = CPF / `2` = CNPJ | |
| 10 | Devedor — CPF/CNPJ | 021 | 035 | 15 | N | | CPF/CNPJ, zeros à esquerda | **validado**: se divergente, rejeita. É o devedor para quem a cobrança foi emitida, não necessariamente a empresa conveniada |
| 11 | Devedor — nome | 036 | 075 | 40 | A | | obrigatório | |
| 12 | Favorecido — tipo de inscrição | 076 | 076 | 1 | N | | `1` = CPF / `2` = CNPJ | |
| 13 | Favorecido — CPF/CNPJ | 077 | 091 | 15 | N | | zeros à esquerda | |
| 14 | Favorecido — nome | 092 | 131 | 40 | A | | obrigatório | |
| 15 | URL / chave de endereçamento | 132 | 210 | 79 | A | | URL extraída do QR Code (dinâmico) ou chave PIX (estático) | ver 2.15 |
| 16 | TXID | 211 | 240 | 30 | N | | opcional | **AMBÍGUO**: ver abaixo |

**AMBÍGUO** (TXID): (a) formato `9(030)` mas o TXID é alfanumérico (exemplo `QB7DRV2WOXJ2CYAAX72JGA6X`); (b) ocupa 231–240, onde os outros segmentos têm as ocorrências do retorno — não se sabe onde vêm as ocorrências do J-52 QR Code no retorno; (c) o texto diz que o TXID tem entre 26 e 35 caracteres e "pode não ser possível incluir por inteiro", "não solicitado para Pix QR Code Dinâmico, se enviado será." (frase incompleta no manual); a p. 22 diz que o TXID do estático tem limite de 25. Sugestão: alfanumérico alinhado à esquerda com brancos.

### 2.15 Extração da URL/chave do QR Code (p. 21–22)

QR Code **dinâmico** (p. 21): no "copia e cola" (BR Code, formato TLV: ID 2 dígitos + tamanho 2 dígitos + valor), localizar o GUI `br.gov.bcb.pix`; logo depois vem o identificador `25` (fixo) e o tamanho da URL; a URL são os N caracteres seguintes. Exemplo:

```
00020126880014br.gov.bcb.pix2566pix-qrcode-h.sicredi.com.br/qr/v2/af62af3caadf43d2a26fa9b03ea0ae895204000053039865802BR5903PIX6006Cidade62070503***6304E583
```

ID `25`, tamanho `66` → URL `pix-qrcode-h.sicredi.com.br/qr/v2/af62af3caadf43d2a26fa9b03ea0ae89`. Algumas guias já trazem a URL destacada como "Payload Location" (exemplo de guia FGTS, ilegível no manual).

QR Code **estático** (p. 22): após o GUI `br.gov.bcb.pix`, o identificador `01` seguido do tamanho da chave. Exemplo:

```
00020101021126610014br.gov.bcb.pix0114056969110001190221teste qrcode estatico520400005303986540410.05802BR5925BENACO REPRESENTACOES LTD6008BRASILIA62280524QB7DRV2WOXJ2CYAAX72JGA6X63047141
```

ID `01`, tamanho `14` → chave `05696911000119`. TXID: ID `62` (tamanho `28`) → sub-ID `05` (fixo) com tamanho `24` → `QB7DRV2WOXJ2CYAAX72JGA6X` (limite de 25 caracteres).

Tabela BR Code de exemplo (p. 22):

| ID | Nome | Tam | Valor |
|---|---|---|---|
| 00 | Payload Format Indicator | 02 | 01 |
| 26 | Merchant Account Information | 58 | sub-ID 00 GUI (14) `br.gov.bcb.pix`; sub-ID 01 chave (36) `123e4567-e12b-12d1-a456-426655440000` |
| 52 | Merchant Category Code | 04 | 0000 (não informado) |
| 53 | Transaction Currency | 03 | 986 (R$) |
| 58 | Country Code | 02 | BR |
| 59 | Merchant Name | 13 | Fulano de Tal |
| 60 | Merchant City | 08 | BRASILIA |
| 62 | Additional Data Field Template | 07 | sub-ID 05 txid (03) `***` |
| 63 | CRC16 | 04 | 0x1D3D — incluindo "6304" (ID 63 e tamanho 04) |

"Extraída a URL/chave, deverá ser gerado o registro ... dividido em duas linhas, na primeira será um registro do segmento J" (e na segunda o J-52).

### 2.16 Segmento Z — somente retorno — tipo 3 (p. 24)

Retorna as autenticações dos pagamentos efetuados de todos os segmentos recebidos. Presente no retorno de todos os tipos de lote (p. 5).

| # | Campo | Ini | Fim | Tam | Tipo | Conteúdo |
|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | `748` |
| 2 | Lote de serviço | 004 | 007 | 4 | N | Nota G007 |
| 3 | Tipo de registro | 008 | 008 | 1 | N | `3` |
| 4 | Nº sequencial do registro no lote | 009 | 013 | 5 | N | Nota G012 |
| 5 | Código do segmento | 014 | 014 | 1 | A | `Z` |
| 6 | Autenticação do pagamento | 015 | 078 | 64 | A | (sem descrição) |
| 7 | Protocolo do pagamento | 079 | 103 | 25 | A | (sem descrição) |
| 8 | Filler | 104 | 230 | 127 | A | brancos |
| 9 | Ocorrências para o retorno | 231 | 240 | 10 | A | Nota G099 |

**AMBÍGUO**: o manual não diz a posição do Z em relação aos demais segmentos (presumivelmente após o último segmento do pagamento: A,B,Z / J,J52,Z / O,Z / N,Z) nem se ele vem para pagamentos apenas agendados ou só para os efetivados.

### 2.17 Trailer de lote — tipo 5 (p. 23)

| # | Campo | Ini | Fim | Tam | Tipo | Dec | Conteúdo / padrão | Observação |
|---|---|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | | `748` | |
| 2 | Lote de serviço | 004 | 007 | 4 | N | | Nota G007 | |
| 3 | Tipo de registro | 008 | 008 | 1 | N | | `5` | |
| 4 | Filler | 009 | 017 | 9 | A | | brancos | |
| 5 | Quantidade de registros do lote | 018 | 023 | 6 | N | | soma dos registros tipo 1, 3 e 5 | inclui header e trailer do lote |
| 6 | Somatória dos valores | 024 | 041 | 18 | N | 2 | soma de todos os pagamentos dos registros 3 | soma do "valor do pagamento" de cada A/J/O/N (o exemplo confirma) |
| 7 | Somatória quantidade moeda | 042 | 059 | 18 | N | | zeros | |
| 8 | Número aviso de débito | 060 | 065 | 6 | N | | branco | **AMBÍGUO**: `9(006)` com "Branco" |
| 9 | Filler | 066 | 230 | 165 | A | | brancos | |
| 10 | Ocorrências para o retorno | 231 | 240 | 10 | A | | Nota G099 | |

### 2.18 Trailer de arquivo — tipo 9 (p. 23)

O título do manual diz "TIPO DE REGISTRO = 5" (erro); o campo tipo de registro é `9`.

| # | Campo | Ini | Fim | Tam | Tipo | Conteúdo |
|---|---|---|---|---|---|---|
| 1 | Código do banco | 001 | 003 | 3 | N | `748` |
| 2 | Lote de serviço | 004 | 007 | 4 | N | `9999` |
| 3 | Tipo de registro | 008 | 008 | 1 | N | `9` |
| 4 | Filler | 009 | 017 | 9 | A | brancos |
| 5 | Quantidade de lotes do arquivo | 018 | 023 | 6 | N | total de lotes (registros tipo 1) |
| 6 | Quantidade de registros do arquivo | 024 | 029 | 6 | N | total de registros tipo 0, 1, 3, 5 e 9 |
| 7 | Quantidade de contas p/ conciliação (lotes) | 030 | 035 | 6 | N | `000000` |
| 8 | Filler | 036 | 240 | 205 | A | brancos |

---

## 3. Tabelas de códigos

### 3.1 Tipo de serviço × forma de lançamento × segmentos (p. 5, 6, 26, 27)

| Tipo de serviço (10–11) | Forma de lançamento (12–13) | Descrição | Segmentos remessa | Segmentos retorno |
|---|---|---|---|---|
| 03 Boleto eletrônico | 30 | Liquidação de títulos do próprio banco (Sicredi) | J + J-52 | J + J-52 + Z |
| 03 Boleto eletrônico | 31 | Pagamento de títulos de outros bancos | J + J-52 | J + J-52 + Z |
| 20 Pagamento fornecedor | 01 | Crédito em conta corrente (só contas Sicredi de 6 dígitos) | A + B | A + B + Z |
| 20 Pagamento fornecedor | 10 | Ordem de pagamento — OP (OP à disposição) | A + B | A + B + Z |
| 20 Pagamento fornecedor | 41 | TED — transferência entre clientes | A + B | A + B + Z |
| 20 Pagamento fornecedor | 45 | PIX transferência | A + B (PIX) | A + B + Z |
| 22 Contas, tributos e impostos | 11 | Pagamento de contas e tributos com código de barras | O | O + Z |
| 22 Contas, tributos e impostos | 16 | Tributo DARF normal | N | N + Z |
| 22 Contas, tributos e impostos | 17 | Tributo GPS | N | N + Z |
| 22 Contas, tributos e impostos | 18 | Tributo DARF Simples | N | N + Z |
| 03 Pagamento PIX QR Code | 47 | PIX QR Code (dinâmico e estático) — **lote próprio** | J + J-52 (QR) | J + J-52 + Z |

- No retorno, o tipo de serviço `03` (boleto) volta como `01` (p. 6 e p. 9). G008 (p. 26) escreve "No Tipo de Serviço 30" — **AMBÍGUO**, deve ser 03.
- G009 lista também `20` e `22` como formas de lançamento (são tipos de serviço; lista do manual reproduzida sem correção).
- AC: código 30 é boleto Sicredi e 31 de outros bancos.
- DOC foi descontinuado (HE): usar TED ou PIX dados bancários.
- O manual não diz explicitamente, mas o header de lote tem uma única forma de lançamento e o exemplo da p. 4 separa os lotes por forma (20/01, 20/41, 22/11): **uma forma de lançamento por lote**. O PIX QR Code exige lote próprio (p. 6).

### 3.2 Tipo de movimento (G013, p. 28) e instrução (G014, p. 28)

| Campo | Código | Significado |
|---|---|---|
| Tipo de movimento (15) | `0` | inclusão |
| | `9` | exclusão |
| Instrução (16–17) | `00` | inclusão do registro detalhe liberado |
| | `99` | exclusão do registro detalhe incluído anteriormente |

Cancelamento: posições 15–17 = `999` (seção 6).

### 3.3 Código de movimento remessa — cobrança (G021, p. 29)

Reproduzido do manual (domínio FEBRABAN de cobrança; o J-52 usa `00`): `01` entrada de títulos; `02` pedido de baixa; `04` concessão de abatimento; `05` cancelamento de abatimento; `06` alteração de vencimento; `07` concessão de desconto; `08` cancelamento de desconto; `09` protestar; `10` sustar protesto e baixar título; `11` sustar protesto e manter em carteira; `12` alteração de juros de mora; `13` dispensar cobrança de juros de mora; `16` alteração do valor de desconto; `17` não conceder desconto; `31` alteração de outros dados (cada banco define os campos); `45` negativação sem protesto; `75` excluir negativação e manter em carteira; `76` excluir negativação e baixar.

### 3.4 Câmara de compensação (G015, p. 28) — Seg. A 18–20

| Código | Uso |
|---|---|
| `000` | crédito em conta (Sicredi) |
| `000` | ordem de pagamento |
| `018` | TED (STR, CIP) — mais utilizado |
| `888` | TED (STR/CIP) usando o ISPB da instituição destinatária; obrigatório preencher "Código ISPB — campo 26.3B do segmento de pagamento, Nota P015" |
| `009` | PIX (SPI) |

**AMBÍGUO**: o código 888 exige um campo "26.3B" e a nota P015 que **não existem neste manual**.

### 3.5 Finalidade de TED (G018, p. 29) — Seg. A 220–224

| Código | Descrição |
|---|---|
| 00001 | Pagamento de impostos, tributos e taxas |
| 00002 | Pagamento a concessionárias de serviço público |
| 00003 | Pagamento de dividendos |
| 00004 | Pagamento de salários |
| 00005 | Pagamento de fornecedores |
| 00006 | Pagamento de honorários |
| 00007 | Pagamento de aluguéis e taxas de condomínio |
| 00008 | Pagamento de duplicatas e títulos |
| 00009 | Pagamento de mensalidade escolar |
| 00010 | Crédito em conta |
| 00011 | Pagamento a corretoras |
| 00101 | Pensão alimentícia |

Demais códigos: dicionário de domínios do SPB no site do Banco Central. Código finalidade complementar (G019, 225–226): "código adotado para complemento da finalidade" — sem domínio no manual.

### 3.6 Finalidade do DOC (G017, p. 28) — descontinuado

`01` crédito em conta; `02` aluguel/condomínio; `03` duplicata/títulos; `04` dividendos; `05` mensalidade escolar; `06` salários; `07` fornecedores; `08` câmbio/fundos/bolsa; `09` repasse de arrecadação/tributos; `10` transferência internacional em real; `11` DOC para poupança; `12` DOC para depósito judicial; `13` outros; `16` bolsa auxílio; `17` remuneração a cooperado; `18` honorários; `19` prebenda. No Seg. A, as posições 218–219 (filler "Nota G017") ficam em branco.

### 3.7 Tipo de chave PIX (G022, p. 29) — Seg. B 15–16

| Código | Tipo | Onde vai a chave |
|---|---|---|
| `01` | Telefone | 128–226 |
| `02` | E-mail | 128–226 (minúsculas) |
| `03` | CPF/CNPJ | 018–032 (128–226 em branco) |
| `04` | Chave aleatória | 128–226 |
| `05` | Dados bancários | Seg. A 21–42 + Seg. B 18–32 + Seg. B 68–91 |

"Forma de iniciação" do PIX: **não há campo nem tabela no manual**; só aparece a ocorrência `PL` (forma de iniciação inválida).

Tipo de conta (dados bancários, Seg. B 90–91): `01` conta corrente, `02` pagamentos, `03` poupança.

### 3.8 Tipo de inscrição

G001 (p. 26) — empresa e favorecido: `0` isento/não informado; `1` CPF; `2` CNPJ.
G010 (p. 27): `0` isento/não informado; `1` CPF; `2` CGC/CNPJ; `3` PIS/PASEP; `9` outros. (As ocorrências AE e AT citam 1, 2, 3 e 9.)

N002 (p. 37) — tipo de identificação do contribuinte (Seg. N 117–118; **atenção à ordem invertida em relação ao G001**):

| Código | Tipo |
|---|---|
| 1 | CNPJ |
| 2 | CPF |
| 3 | NIT / PIS / PASEP |
| 4 | CEI |
| 6 | NB |
| 7 | Nº do título |
| 8 | DEBCAD |
| 9 | Referência |

N001: código da receita (obtido na Receita Federal); para o Simples é único: `6106`. N003: identificação do contribuinte conforme o tipo.

### 3.9 Mensagens (G011, p. 27)

- Informação 1 (header de lote 103–142): genérica, consta em todos os avisos do lote.
- Informação 2 (Seg. A 178–217): específica do detalhe. Pode ser agregada à Informação 1 (até 80 caracteres).
- Formatação SIAPE: 178–197 (órgão 178–182, UPAG 183–191, UG 192–197); depósito judicial (formas 71 e 72): 198–215; situação funcional: 216 (`1` ativo, `2` pensão alimentícia ativo, `3` aposentado, `4` pensão alimentícia aposentado, `5` pensionista, `6` pensão alimentícia pensionista). Não se aplicam às formas de lançamento deste manual.

### 3.10 Ocorrências do retorno (G099, p. 31–37)

Posições 231–240 do header de lote, segmentos A, J, J (QR), O, N, Z e trailer de lote; até 5 códigos de 2 posições (ex.: `BD` + 8 brancos, ou `AGAN      `). A leitura principal é 231–232 (seção 7).

| Código | Descrição (manual) | Complemento / onde verificar |
|---|---|---|
| 00 | Crédito ou débito efetivado | pagamento confirmado, compromisso efetivamente pago/liquidado |
| 01 | Insuficiência de fundos — débito não efetuado | saldo insuficiente |
| 02 | Crédito ou débito cancelado pelo pagador/credor | compromisso agendado foi cancelado |
| 03 | Débito autorizado pela agência — efetuado | autorizado e efetivado pela agência |
| 11 | Agência/conta corrente/DV inválido | nº do documento, CPF ou conta do beneficiário inválido; conferir Seg. A banco 21–23, agência 24–28, conta 30–41, DV 42 |
| AA | Controle inválido | movimento com data/hora de gravação de outro já processado (arquivo duplicado); campos de controle (banco, lote, registro) inválidos |
| AB | Tipo de operação inválido | header de lote coluna 9 = `C`; "posições 223 a 224 do header de lote deverá conter '01'" (AMBÍGUO, ver 2.2) |
| AC | Tipo de serviço inválido | header de lote 10–11 incompatível com a forma; boleto: 30 Sicredi, 31 outros bancos |
| AD | Forma de lançamento inválida | idem (texto igual ao AC) |
| AE | Tipo/número de inscrição inválido | posição 18 e 19–32 dos headers |
| AF | Código de convênio inválido | headers, posição 33 a 52 |
| AG | Agência/conta corrente/DV inválido | Seg. A 21–23, 24–28, 30–41, 42 |
| AH | Nº sequencial do registro no lote inválido | 9–13, crescente, começando em 00001 em cada lote |
| AI | Código de segmento de detalhe inválido | (texto do manual repete a regra do sequencial) |
| AJ | Tipo de movimento inválido | posição 15 (`0`/`9`); Seg. N 111–116 zerado; código de barras do tributo já pago |
| AK | Código da câmara de compensação inválido | ex.: crédito em conta com câmara 018 (ver G015) |
| AL | Código do banco favorecido ou depositário inválido | Seg. A 21–23 |
| AM | Agência mantenedora da conta do favorecido inválida | Seg. A 24–28, DV 29 |
| AN | Conta corrente/DV do favorecido inválido | Seg. A 30–41, DV 42; conta encerrada ou bloqueada |
| AO | Nome do favorecido não informado | nome em branco; J-52 não enviado em boletos |
| AP | Data lançamento inválido | ver 1.8 (data zerada/inválida, anterior à data base, prazo de cancelamento, desconto > vencimento, horário limite, TED/títulos 250K, data não permitida); incluir de novo após regularizar |
| AQ | Tipo/quantidade da moeda inválido | |
| AR | Valor do lançamento inválido | A 120–134 e 163–177; J 153–167; O 108–122; N 96–110 |
| AS | Aviso ao favorecido — identificação inválida | A posição 230; B posição 226; `0` = não emite |
| AT | Tipo/número de inscrição do favorecido inválido | Seg. B 18 e 19–32 |
| AU | Logradouro do favorecido não informado | Seg. B 33–62 |
| AV | Nº do local do favorecido não informado | Seg. B 63–67 |
| AW | Cidade do favorecido não informada | Seg. B 98–117 |
| AX | CEP/complemento do favorecido inválido | Seg. B 118–123 / 123–125 |
| AY | Sigla do estado do favorecido inválida | Seg. B 126–127 |
| AZ | Código/nome do banco depositário inválido | banco inválido, não numérico ou zerado |
| BA | Código/nome da agência depositária não informado | títulos rastreados ou DDA |
| BB | Seu número inválido | compromisso já cadastrado (duplicidade) |
| BC | Nosso número inválido | nosso número irregular |
| BD | Inclusão efetuada com sucesso | pagamento agendado (autorizado ou desautorizado) |
| BE | Alteração efetuada com sucesso | autorização de pagamento via arquivo |
| BF | Exclusão efetuada com sucesso | pagamento excluído |
| BG | Agência/conta impedida legalmente/bloqueada | |
| BH | Empresa não pagou salário | |
| BI | Falecimento do mutuário | |
| BJ | Empresa não enviou remessa do mutuário | |
| BK | Empresa não enviou remessa no vencimento | |
| BL | Valor da parcela inválida | |
| BM | Identificação do contrato inválida | |
| BN | Operação de consignação incluída com sucesso | |
| BO | Operação de consignação alterada com sucesso | |
| BP | Operação de consignação excluída com sucesso | |
| BQ | Operação de consignação liquidada com sucesso | |
| CA | Código de barras — código do banco inválido | J 18–61 inválido, deslocado ou em branco; boleto em lote inválido |
| CB | Código de barras — código da moeda inválido | J 18–61; banco em 18–20; só numérico |
| CC | Código de barras — dígito verificador geral inválido | DV geral na posição 22 do registro (5ª do código de barras) |
| CD | Código de barras — valor do título inválido | valor nas posições 27–36 do registro |
| CE | Código de barras — campo livre inválido | campo livre nas posições 37–61 |
| CF | Valor do documento inválido | J 100–114 |
| CG | Valor do abatimento inválido | J 115–129 |
| CH | Valor do desconto inválido | J 115–129 |
| CI | Valor de mora inválido | J 130–144 |
| CJ | Valor da multa inválido | J 130–144 |
| CK | Valor do IR inválido | Seg. C 18–32 (segmento C não existe neste manual) |
| CL | Valor do ISS inválido | 33–47 |
| CM | Valor do IOF inválido | Seg. C 48–62 |
| CN | Valor de outras deduções inválido | Seg. C 63–77 |
| CO | Valor de outros acréscimos inválido | Seg. C 78–92 |
| CP | Valor do INSS inválido | Seg. C 113–127 |
| HA | Lote não aceito | movimento já processado (duplicado) ou registro/segmento incorreto |
| HB | Inscrição da empresa inválida para o contrato | headers 19–32 × convênio 33–38 |
| HC | Convênio com a empresa inexistente/inválido para o contrato | headers 33–38 |
| HD | Agência/conta corrente da empresa inexistente/inválido para o contrato | headers 53–57, DV 58, conta 59–70, DV 71 |
| HE | Tipo de serviço inválido para o contrato | header de lote 10–11; serviço não contratado; DOC descontinuado |
| HF | Conta corrente da empresa com saldo insuficiente | |
| HG | Lote de serviço fora de sequência | 4–7; sequencial 9–13 crescente por lote |
| HH | Lote de serviço inválido | lote repetido ou fora de sequência (iniciar em 0001) |
| HI | Arquivo não aceito | arquivo rejeitado por recusas nos detalhes |
| HJ | Tipo de registro inválido | posição 8: 0, 1, 2, 3, 4, 5, 9 |
| HK | Código remessa/retorno inválido | header de arquivo 143 = `1` |
| HL | Versão de leiaute inválida | header de lote 14–16 (PAGFOR 045, títulos 040, tributos 012); header de arquivo 164–166 = `089` |
| HM | Mutuário não identificado | |
| HN | Tipo do benefício não permite empréstimo | |
| HO | Benefício cessado/suspenso | |
| HP | Benefício possui representante legal | |
| HQ | Benefício é do tipo PA (pensão alimentícia) | |
| HR | Quantidade de contratos permitida excedida | |
| HS | Benefício não pertence ao banco informado | |
| HT | Início do desconto informado já ultrapassado | |
| HU | Número da parcela inválida | |
| HV | Quantidade de parcela inválida | |
| HW | Margem consignável excedida para o mutuário dentro do prazo do contrato | |
| HX | Empréstimo já cadastrado | |
| HY | Empréstimo inexistente | |
| HZ | Empréstimo já encerrado | |
| H1 | Arquivo sem trailer | falta o registro tipo 9 |
| H2 | Mutuário sem crédito na competência | |
| H3 | Não descontado — outros motivos | |
| H4 | Retorno de crédito não pago | estorno quando os dados do favorecido estão incorretos |
| H5 | Cancelamento de empréstimo retroativo | |
| H6 | Outros motivos de glosa | |
| H7 | Margem consignável excedida para o mutuário acima do prazo do contrato | |
| H8 | Mutuário desligado do empregador | |
| H9 | Mutuário afastado por licença | |
| PA | PIX não efetivado | |
| PB | Transação interrompida devido a erro no PSP do recebedor | |
| PC | Número da conta transacional encerrada no PSP do recebedor | |
| PD | Tipo incorreto para a conta transacional especificada | |
| PE | Tipo de transação não é suportado/autorizado na conta transacional especificada | |
| PF | CPF/CNPJ do usuário recebedor não é consistente com o titular da conta transacional especificada | |
| PG | CPF/CNPJ do usuário recebedor incorreto | |
| PH | Ordem rejeitada pelo PSP do recebedor | |
| PI | ISPB do PSP do pagador inválido ou inexistente | |
| PJ | Chave não cadastrada no DICT | |
| PK | QR Code inválido/vencido | |
| PL | Forma de iniciação inválida | |
| PM | Chave de pagamento inválida | |
| PN | Chave de pagamento não informada | |
| TA | Lote não aceito — totais do lote com diferença | trailer de lote 18–23 e 24–41; trailer de arquivo 18–23 e 24–29 |
| YA | Título não encontrado | não localizado na CIP |
| YB | Identificador registro opcional inválido | J-52 18–19 = `52`; Seg. N DARF: número de referência 143–159 obrigatório |
| YC | Código padrão inválido | alegação de sacado |
| YD | Código de ocorrência inválido | alegação de sacado |
| YE | Complemento de ocorrência inválido | alegação de sacado |
| YF | Alegação já informada | alegação de sacado |
| ZA | Agência/conta do favorecido substituída | informativo (aparece duas vezes no manual) |
| ZB | Divergência entre primeiro e último nome do beneficiário × Receita Federal | |
| ZC | Confirmação de antecipação de valor | |
| ZD | Antecipação parcial de valor | |
| ZE | Título bloqueado na base | bloqueado ou não encontrado na CIP |
| ZF | Sistema em contingência — título valor maior que referência | (aparece duas vezes) |
| ZG | Sistema em contingência — título vencido | |
| ZH | Sistema em contingência — título indexado | |
| ZI | Beneficiário divergente | beneficiário ou pagador divergente da CIP |
| ZJ | Limite de pagamentos parciais excedido | |
| ZK | Boleto já liquidado | na CIP |

"As ocorrências iniciadas com 'Z' têm caráter informativo" (p. 37). O manual não classifica os demais códigos em sucesso/erro; pelos textos: **sucesso/confirmação** = `00`, `03`, `BD`, `BE`, `BF` (e `BN`–`BQ`, consignação); **informativos** = `Z*`; `02` = cancelado; os demais = rejeição/erro.

---

## 4. Retorno: o que muda em relação à remessa

| Registro | Diferença no retorno | Página |
|---|---|---|
| Header de arquivo | 143 = `2` (retorno); hora de geração (152–157) **em branco** | p. 8 |
| Header de lote | tipo de serviço `03` (boleto) volta como `01`; 231–240 com ocorrências | p. 6, 9, 26 |
| Segmento A | 155–162 data real do pagamento ("Retorno"); 163–177 valor real do pagamento; 231–240 ocorrências | p. 10 |
| Segmentos J, J (QR), O, N | 231–240 ocorrências | p. 14, 16, 17, 19 |
| Segmento Z (novo) | após os segmentos do pagamento: autenticação (015–078) e protocolo (079–103), 231–240 ocorrências | p. 5, 24 |
| Trailer de lote | 231–240 ocorrências | p. 23 |

- Um retorno para cada remessa importada (p. 7). O retorno informa se foi agendado, pago com sucesso ou criticado (p. 25).
- **Leitura**: posições 231–232 dizem se foi efetivado ou criticado (p. 25); ler as cinco ocorrências de 231–240.
- "Nº do documento banco" (A 135–154, J 203–222, O 143–162, N 038–057): brancos na remessa. **AMBÍGUO**: o manual não diz que o banco o preenche no retorno.
- O manual não descreve se os segmentos B e J-52 retornam alterados (o B e o J-52 não têm campo de ocorrências).

---

## 5. Regras de validação descritas no manual

- **Conta da empresa** (headers): agência 53–57 + DV 58, conta 59–70 + DV 71 (HD); DV de 2 posições → usar a 1ª (G006, exemplo `45981-3` → DV `3`). O DV agência/conta (72) fica em branco.
- **Convênio**: código do contrato com o Sicredi (G002), conferido com a inscrição da empresa (HB, HC).
- **Crédito em conta (20/01)**: só contas Sicredi, sempre com 6 dígitos; contas Sicredi com mais dígitos (Woop, Plataforma) devem ir por PIX dados bancários (p. 6). Câmara `000` (AK).
- **TED (20/41)**: câmara `018` (ou `888` com ISPB); finalidade em 220–224 (G018).
- **Favorecido (Seg. A)**: banco 3 dígitos com zeros à esquerda (ex.: `001`), agência 5 dígitos (ex.: `00116`), conta 30–41, DV 42 (11, AG, AL, AM, AN). Nome obrigatório (AO).
- **Seg. B**: tipo e número de inscrição coerentes (AT); endereço opcional no layout, mas há ocorrências AU, AV, AW, AX, AY se não informado/inválido.
- **PIX**: ver 2.5 (o que é validado por tipo de chave); e-mail minúsculo; telefone `+55DDNNNNNNNNN`; aleatória com traços (36).
- **Boleto (J)**: código de barras de 44 posições em 18–61, só numérico; banco em 18–20, moeda na 21, DV geral na 22, fator/valor (valor em 27–36 do registro = posições 10–19 do código de barras) e campo livre em 37–61 (CA, CB, CC, CD, CE). A linha digitável deve ser **convertida para código de barras** conferindo os dígitos verificadores dos campos (G025, para o Seg. O; G020 só diz "código de barras que consta no boleto"). Valores numéricos: nominal (CF), desconto+abatimento (CG/CH), multa+juros (CI/CJ). Data de desconto não pode ser maior que o vencimento (AP). Moeda `09`. Pagador e beneficiário do J-52 devem ser os do boleto; divergência com a CIP gera ZI; título não encontrado YA; já liquidado ZK; bloqueado ZE.
- **J-52 obrigatório** em todo pagamento de boleto (30 e 31) e em todo PIX QR Code (47) (p. 15, 20); a falta gera AO; identificação `52` em 18–19 (YB).
- **O manual não define fórmula de relação entre valores do J** (ex.: pagamento = nominal − desconto + multa/juros); só define que cada campo é obrigatório (zeros quando não houver).
- **PIX QR Code**: CPF/CNPJ do devedor validado (diverge → rejeição); QR inválido/vencido PK.
- **Tributos (O/N)**: código de barras do Seg. O lido por leitora ou convertido da digitação (G025); DARF exige número de referência 143–159 (YB); 111–116 não pode estar zerado (AJ); GPS com valor mínimo.
- **Valores**: A 120–134, J 153–167, O 108–122, N 96–110 (AR).
- **Sequenciais e totais**: lote 4–7 sequencial a partir de 0001 (HG, HH); registro 9–13 a partir de 00001 (AH); totais do trailer de lote e de arquivo (TA); trailer obrigatório (H1); tipo de registro na posição 8 (HJ).
- **Duplicidade**: seu número já cadastrado (BB), arquivo/lote já processado (AA, HA).

---

## 6. Cancelamento (p. 25)

- Enviar **nova remessa** com o próximo NSA, contendo **somente** os pagamentos a cancelar.
- Cada pagamento vai completo (A+B, J+J-52, O ou N), mas **só o segmento principal (A, J, O, N)** muda: posições 15–17 de `000` para `999` (tipo de movimento `9` + instrução `99`).
- Fora do prazo limite gera AP. Sucesso: BF.

---

## 7. Exemplos de arquivo do manual

### 7.1 MODELO.TXT (p. 4)

Imagem de editor com as colunas 0–27 e 168–240 (o meio está oculto). Transcrição do que é legível — **não é um arquivo completo** e serve só para ver a estrutura: header de arquivo, três lotes (20/01 e 20/41 com A+B; 22/11 com O), trailer de arquivo.

```
linha  colunas 1–27 (aprox.)            | colunas ~168–240 (aprox.)
 1  74800000         2000000000|0000000   (header de arquivo)
 2  74800011C2001042 2000000000|  00000          XXXXXXXXXX        00000000RS   (header lote 1: serv. 20, forma 01, versão 042)
 3  7480001300001A00000074800 00|0000000000000                                  0
 4  7480001300002B   0000000000|000...000                                  0000000
 5  7480001300003A00000074800 00|0000000000000                                  0
 6  7480001300004B   0000000000|000...000                                  0000000
 7  7480001300005A00000074800 00|0000000000000                                  0
 8  7480001300006B   0000000000|000...000                                  0000000
 9  74800015         0000080000|                (trailer lote 1: 8 registros)
10  74800021C2041042 2000000000|  00000          XXXXXXXXXX        00000000RS   (header lote 2: serv. 20, forma 41, versão 042)
11–16  idem lote 1 com lote 0002 (A/B alternados, sequenciais 00001–00006)
17  74800025         0000080000|
18  74800031C2211042 2000000000|  00000          XXXXXXXXXX        00000000RS   (header lote 3: serv. 22, forma 11, versão 042)
19  7480003300001O00008361000001|
20  7480003300002O00008361000001|
21  7480003300003O00008361000001|
22  7480003300004O00008361000001|
23  74800035         0000060000|                (trailer lote 3: 6 registros)
24  74899999         0000240000|                (trailer de arquivo: 3 lotes? / 24 registros)
25  (linha vazia = CRLF final)
```

Leitura possível: no header de lote, "00000" ≈ 173–177 (número), "XXXXXXXXXX" ≈ 193–202 (cidade), "00000000RS" ≈ 213–222 (CEP 5+3 e UF); no Seg. A, `0` na 230 (aviso); no Seg. B, `0000000` ≈ 226–232 (aviso + SIAPE). O trailer de arquivo mostra `000024` em 24–29 (24 registros) — o campo 18–23 está parcialmente oculto. **AMBÍGUO**: o caractere entre as colunas 27 e 168 está escondido pela imagem; os detalhes do Seg. O começam com `000083610000...` (código de barras de concessionária, que começa com 8).

### 7.2 Lote PIX 20/45 (p. 13)

Imagem de baixa resolução (colunas 0–~165). Transcrição aproximada:

```
 1 74800000         20999999999999WWWW                    001317000000000033333 EMPRESA CONVENIADA               BANCO COOPERATIVO SICREDI S.A.      114062021133751000001 05...
 2 74800011C2045012 20999999999999WWWW                    001317000000000033333 EMPRESA CONVENIADA                                                   AV.ASSIS BRASIL XXXX
 3 7480001300001A0000097480011600000000654321 FAVORECIDO 1                 PIX TEL 01                14062021BRL000000000000000000000000000001    00000000000...
 4 7480001300002B01 100099999999999ENDERECO                                                                               +55DD999999999
 5 7480001300003A0000097480011600000000654321 FAVORECIDO 2                 PIX EMAIL 02              14062021BRL000000000000000000000000000001    00000000000...
 6 7480001300004B02 100099999999999ENDERECO                                                                               XXXXXXX@gmail.com
 7 7480001300005A0000097480011600000000654321 FAVORECIDO 3                 PIX CPF 03                14062021BRL000000000000000000000000000001    00000000000...
 8 7480001300006B03 100099999999999ENDERECO
 9 7480001300007A0000097480011600000000654321 FAVORECIDO 4                 PIX ALEAT 04              14062021BRL000000000000000000000000000001    00000000000...
10 7480001300008B04 100099999999999ENDERECO                                                                               af99b9c1-999f-9d9b-9cc9-d1f9ef0f9c9d
11 7480001300009A0000097480011600000000654321 FAVORECIDO 5                 PIX CC 05                 14062021BRL000000000000000000000000000001    00000000000...
12 7480001300010B05 100099999999999         0009542692200411815210 1 (≈ 068–091)
13 74800015         000012000000000000000005
14 74899999         000012000014000000
```

Pontos confirmados pelo exemplo: header de lote `C` + `20` + `45` + versão `012`; Seg. A com câmara `009`, banco `748`, agência `00116`, DV agência `0`, conta `000000065432`, DV `1`; data de pagamento 14/06/2021; `BRL`; quantidade de moeda zeros; valor `000000000000001` (R$ 0,01); "PIX TEL 01" etc. no seu número (74–93); Seg. B com tipo de chave em 15–16 (`01`…`05`), branco em 17, `1` (CPF) em 18, CPF em 19–32, `ENDERECO` em 33+ (Informação 10); chave em 128+; dados bancários em 68–91 (`00095426922004` `11815210`... — a parte final está cortada/ilegível; pelo diagrama da mesma página o formato é CPF/CNPJ 14 + ISPB 8 + tipo de conta 2). Trailer de lote: 12 registros (1 header + 10 detalhes + 1 trailer), soma `000000000000000005` = R$ 0,05. Trailer de arquivo: 24–29 = `000014` (14 registros, confere); 18–23 aparece como `000012` — **AMBÍGUO**: o arquivo tem 1 lote, então o exemplo está errado nesse campo (ou a imagem está ilegível); seguir a regra do layout (quantidade de lotes).
**AMBÍGUO**: espaçamentos e alguns dígitos foram lidos de imagem com pouca resolução; usar só como ilustração. O header de arquivo do exemplo traz "WWWW" no convênio (33–36).

### 7.3 BR Codes (p. 21–22)

Ver 2.15.

---

## 8. Pontos AMBÍGUOS (resumo)

1. Casas decimais dos valores: só o Seg. O escreve V2; o exemplo da p. 13 confirma 2 decimais implícitos (1.9).
2. Versão do layout: tabelas dizem "livre"; HL exige `089` no header de arquivo e 045/040/012 no header de lote; exemplos usam 042 e 012 (2.1, 2.2).
3. Convênio: layout 33–36 X(4); ocorrências citam 33–52 e 33–38.
4. Header de lote 223–224 = "01" na ocorrência AB × filler no layout.
5. Seg. B (crédito/TED): campos 211–225, 227–232 e 233–240 com tipo numérico e conteúdo "Brancos"; CEP 118–125 × AX/G023 (CEP 5 + complemento 3).
6. Seg. B PIX: bloco 063–232 escrito como X(065) (são 170); G024 numera as chaves de forma diferente de G022 e cita 128–232.
7. Nota "\*\* informar 0" no Seg. A para PIX sem dizer o campo.
8. J-52 PIX QR: TXID 211–240 numérico, sobrepõe as ocorrências; frase incompleta sobre o TXID dinâmico.
9. DARF Simples: quatro campos com tamanho declarado diferente das posições; decimais do percentual não informados.
10. Tabela da p. 6 chama GPS de N2 e DARF Simples de N3; páginas 17–18 usam N1 GPS, N2 DARF, N3 Simples.
11. Câmara 888 exige "campo 26.3B" e "nota P015" que não existem no manual.
12. Ocorrências CK–CP citam um Segmento C que não existe no manual.
13. Retorno: posição do Segmento Z, conteúdo do "nº documento banco" e ocorrências do J-52/B não descritos; nome do retorno só com CCC.
14. G008 fala em "Tipo de Serviço 30" retornando 01 (deveria ser 03).
15. Trailer de arquivo intitulado "TIPO DE REGISTRO = 5" (o campo é 9); NSA do header referencia a nota G007 em vez da G006.
16. Não constam no manual: horários de corte, ambiente de homologação, forma de iniciação PIX (só a ocorrência PL), regras de cálculo entre valores do boleto.
