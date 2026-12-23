# Bloco K: saldos e produção (etapa 4c, entregas 2 e 3)

22/12/2026. Sem chamado: Refatoração. Decisões 2 a 7 e 9 de `bloco_k_uf.md`. A decisão 8 e o K220 são a entrega 3: seção "Produção".

## O que sai no arquivo

| Registro | Conteúdo |
|---|---|
| K010 | Leiaute: 2 só saldos, 0 simplificado, 1 completo |
| K100 | Período da apuração |
| K200 | Saldo de cada produto no último dia do mês, na unidade do 0200 (unidade base) |
| K220 | Reclassificação de produto informada na tela (simplificado e completo) |
| K230 | Ordem de produção ou produto de lote de montagem do mês (simplificado e completo) |
| K235 | Consumo da ordem por dia e componente (só completo) |
| K280 | Correção do saldo de um mês já transmitido, só a que o usuário escolheu |

Só entra com o parâmetro `sped_bloco_k` da empresa em `SALDOS`, `SIMPLIFICADO` ou `COMPLETO` e com o mês **fechado** em SPED > Estoque do bloco K. Mês
não apurado ou aberto bloqueia a geração. Empresa do Simples Nacional é dispensada. Com o parâmetro em `NAO_GERA` (padrão) o
arquivo não muda.

## Tela e tabelas

`sped_estoque_apuracao` (uma linha por empresa e mês), `sped_estoque_saldo` (K200) e `sped_estoque_correcao` (K280). O SPED
lê o que está gravado: movimento lançado depois não muda o mês fechado. API em `/contabil_estoque_sped`, serviço em
`services/contabil/estoque_sped/` (`leitura.js` banco, `regras.js` contas, `index.js` gravação, `consulta.js` tela),
registros em `services/sped_fiscal/blocoK.js`. Permissão 1067: .01 consultar, .02 apurar e escolher as correções, .03 fechar
e reabrir, .04 relatórios.

## Regras

- **Mês**: precisa ter terminado; o saldo é o do último dia.
- **Origem MOVIMENTOS**: estoque de hoje nos setores da empresa menos os movimentos posteriores à data, como no Extrato de
  produtos. Setor de dropship fica fora. Cancelados, `ENT_SAI` X e TIPO I (diferença de inventário) não contam.
- **Origem INVENTARIO**: inventário encerrado da empresa com a data final no último dia do mês. Vale como estoque próprio.
- **Produtos**: TIPO_ITEM 00 a 06 e 10. Vale o "Tipo no SPED" do produto (`cad_prod.TIPO_ITEM_SPED`) e, sem ele, o tipo do
  produto. Máquina/Ferramenta (TIPO 11) só entra com o "Tipo no SPED" informado.
- **Terceiros** (`mvto_saldos`): o E/S do saldo depende do cadastro da transação e não serve. Valem o sentido da nota e o
  CFOP: remessa é de quem manda, retorno é de quem recebe. Em CFOP sem essa informação (x.949) e no acerto manual decide o
  saldo do participante. O acerto manual não tem empresa: entra só quando há uma empresa ativa; com várias, vira aviso.
- **Negativo**: é gravado e mostrado, não vai no arquivo e vira aviso na validação.
- **Correções**: ao apurar, o saldo dos meses fechados pelos movimentos e já transmitidos com o bloco K (até 12 meses) é
  calculado de novo. A diferença nasce fora do arquivo, e o usuário escolhe. O informado é o K200 do mês somado às correções
  já levadas em meses fechados.
- **Transmissão**: a geração guarda `resumo.blocoK` com o código da apuração e a hora do fechamento. Se o mês foi reaberto
  depois, o arquivo não pode ser marcado como transmitido (409). Transmitido, o mês não reabre.
- **Tipo mudado**: se o tipo do produto mudou para um que o bloco não aceita, a geração é bloqueada até apurar de novo.

## Produção

Leiaute lido do parâmetro ao apurar e gravado na apuração (`LEIAUTE`). Se o parâmetro mudar depois, a geração é bloqueada até
apurar de novo. Tabelas `sped_estoque_producao` (K230), `sped_estoque_consumo` (K235) e `sped_estoque_reclassificacao` (K220),
apagadas junto com a apuração. Leitura em `leitura_producao.js`, regras em `producao.js`, K220 em `reclassificacao.js`.

- **Movimentos**: `mvto_produtos` TIPO P (entrada do produzido), PU, PP e PST (saídas), PSD e PED (devoluções, que abatem o
  consumo). Quantidade zero e cancelado não contam. Só setores da empresa, sem os de dropship.
- **Quantidade** (K230): a que entrou no estoque no mês, na unidade base, com 6 casas.
- **Início**: o da ordem ou o do primeiro movimento, o que vier antes. **Conclusão**: o término ou o último movimento, o que
  vier depois, só com a ordem encerrada; vazia se passar do fim do mês.
- **Lote de montagem**: uma linha por produto montado, documento `LM` + número do lote. O consumo é ligado pelo item do
  movimento (item × 1000 + sequência); no lote feito no desktop, só quando há um produto.
- **Simplificado**: sem K235 e sem ordem com quantidade zero.
- **Ficam de fora, com o motivo na tela**: produto que não é acabado nem em processo (03 ou 04), ordem encerrada sem entrada no
  estoque e, no completo, ordem iniciada no mês com produção e sem consumo.
- **Só avisos**: componente de tipo que o K235 não aceita (uso e consumo, máquina, intermediário), retalho ou subproduto,
  consumo do próprio produto, movimento de ordem que não existe mais ou de setor de outra empresa ou inexistente.
- **Reclassificação** (K220): digitada, porque o SAX não tem movimento que ligue os dois produtos. Não mexe no estoque. "Apurar
  de novo" mantém o que foi informado. Uma por data, origem e destino.
- **Não feito**: correção da produção de mês já transmitido (K270 e K275) e os registros da decisão 9.
- **Limite conhecido**: movimento de lote feito no desktop sem `LOTE_MONTAGEM_ID` é lido como da ordem de mesmo número.

O desktop usava a previsão no lugar da conclusão, a unidade de entrada, e só o PU no consumo.

## Sugestão de leiaute

Pelo CNAE (Ajuste SINIEF 02/09, cláusula terceira, § 7º), em `regras.js`, `sugerirLeiaute`: divisões da indústria com
leiaute completo, demais indústrias e atacadistas 462 a 469 só com saldos. É sugestão na tela: quem confirma é o contador.

## Frente ao desktop

O desktop soma só as notas dos produtos TIPO 1, 7 e 8, na unidade de entrada, não acha o saldo anterior e erra a data do K280
em janeiro. As tabelas `sped_efd.k200` e `k280` não são lidas nem mudadas.

## Conferência

- Base local com dados reais, empresa 1, 11/2026: 1.151 saldos no arquivo, 2.522 negativos (2.426 de produto acabado, porque
  a produção não dá entrada no estoque) e 694 máquinas/ferramentas com estoque fora. Nenhum erro de leiaute.
- Com o parâmetro desligado, os cinco arquivos reais comparados saíram idênticos aos de antes.
- Produção na mesma base, oito meses de 2023: a quantidade produzida é igual à soma das entradas TIPO P de cada mês, e o consumo
  difere da soma dos movimentos só pelos componentes de uso e consumo ou máquina e pelos de setor inexistente. Até 0,3 s por mês.
- Falta validar no PVA.
