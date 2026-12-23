# Bloco K: saldos de estoque (etapa 4c, entrega 2)

22/12/2026. Sem chamado: Refatoração. Decisões 2 a 7 e 9 de `bloco_k_uf.md`. A produção (K220, K230 e K235) é a entrega 3.

## O que sai no arquivo

| Registro | Conteúdo |
|---|---|
| K010 | Leiaute 2, só os saldos de estoque |
| K100 | Período da apuração |
| K200 | Saldo de cada produto no último dia do mês, na unidade do 0200 (unidade base) |
| K280 | Correção do saldo de um mês já transmitido, só a que o usuário escolheu |

Só entra com o parâmetro `sped_bloco_k` da empresa em `SALDOS` e com o mês **fechado** em SPED > Estoque do bloco K. Mês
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
- Falta validar no PVA.
