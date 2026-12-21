# Integração Demander — levantamento do desktop (19/12/2026)

Demander é um portal B2B / força de vendas. A integração do SAX desktop **só traz** dados da Demander para o SAX
(pedidos e clientes); nada é enviado de volta (`IntegrarObjeto` responde "INTEGRACAO DO OBJETO NÃO IMPLEMENTADA").

## Fontes (../newsax, ramo develop)

| Arquivo | O que faz |
|---|---|
| `_Shared/integracoes/demander/uIntegracaoDemander.pas` | leitura, importação de clientes e pedidos, faturamento, relatório da sincronização |
| `_Shared/integracoes/demander/uArquivoDemander.pas` | leitor do arquivo (cabeçalho e registros 16, 17 e 18) |
| `_Shared/integracoes/demander/uParametrosIntegracaoDemander.pas` + `uFrmParametroIntegracaoDemander` | parâmetros por empresa (Empresas > botão direito > Integrações > Demander) |
| `_Shared/integracoes/demander/uFaturamentoPedidoDEMANDER.pas` | faturamento automático por empresa |
| `ServiceIntegracao/uPrincipal.pas` | rotina automática (`INTEGRACAO_AUTOMATICA`) |
| `ServiceAPI/uDmService.pas` `wsProntaEntrega` | `POST /sax/demander/ws-pronta-entrega` (pedido enviado pela Demander) |
| `_Shared/u_IntegracaoSAXWeb.pas` | botão "Sincronizar pedidos Demander" (permissão 433.94) |

Sem uso: `uFrmProdutoDemanderFilial` / `produto_demander_filial` e `produto_demander_ids` (menus ocultos nos produtos e
padronizados; a busca por `produto_demander_ids` está comentada), `InserePendenciaIntegracaoDemander` (nunca chamada).

## Leitura

1. `GET <URL>/?token=<TOKEN>&periodoInicial=<aaaa-mm-dd hh:nn:ss>` (data da última integração) devolve, no corpo, a URL
   do arquivo.
2. `GET <essa URL>` devolve o arquivo de texto.

Limite da Demander: **2 requisições a cada 300 segundos** (429). O desktop esperava 5 minutos e tentava até 3 vezes.
URL usada pelos clientes: `https://busca-erp.demander.com.br/demander/producao/webservice/integracao/retta/exportacao_dados.php`.

A data da última integração só avançava (para a data do cabeçalho do arquivo) quando **todos** os pedidos entravam:
um pedido com erro fazia o desktop ler tudo de novo a cada rodada.

## Arquivo

Uma linha por registro, campos separados por `|`, decimal com ponto, datas `aaaa-mm-dd hh:nn:ss`.

- **Cabeçalho** (1ª linha): descrição | id | data da requisição | data do arquivo. Pela ServiceAPI vem
  `HEADER VIA API|1|0|0`.
- **16 — pedido** (campos usados): 1 identificador (→ `cad_orca.DEMANDER_ID`), 3 forma de pagamento (= `tip_rece.CODIGO`),
  4 condição de pagamento (= `cad_fpgt.CODIGO`), 5 status, 7 código do cliente na Demander, 8 CPF/CNPJ, 9 lista de preço
  (= `tab_precos.CODIGO`), 10 vendedor (= `cad_vend.CODIGO`), 12 número do pedido (→ `COD_EXTERNO` e `ID_INTERNA`),
  15 emissão, 16 produtos com acréscimo, 21 observação interna, 25 tipo de pedido (= `tipos_pedidos.CODIGO`),
  26 previsão de entrega, 31 frete, 32 total, 36 cancelado (1), 37 observação para o cliente, 40 desconto,
  44 transportadora (= `cad_forn.CODIGO`), 56/57 peso bruto/líquido, 61 observação da integração, 72 despesas acessórias.
- **17 — item** (segue o seu 16): 2 produto (= `cad_prod.CODIGO`), 6 total com desconto, 7 unitário sem desconto,
  8 unitário com desconto, 9 quantidade, 11 observação, 29 unitário da lista, 30 taxa adicional, 36 frete.
- **18 — cliente**: 1 código na Demander, 2 CPF/CNPJ, 10 razão social, 11 fantasia, 15/16 telefones, 17 e-mail,
  18 e-mail da NF-e, 19 e-mail financeiro, 21 endereço, 22 bairro, 23 CEP, 24 UF, 28 número, 29 complemento,
  36 inscrição estadual, 8 cidade (código).

## Importação (sincronizarPedidos)

- Para cada empresa com `ATIVO = 'S'`: lê o arquivo com o token dela; o pedido vai para essa empresa.
- **Clientes (18)**: pelo `cad_clie.DEMANDER_ID`; senão pelo CPF/CNPJ (e grava o código); senão cadastra (sexo "M" fixo,
  telefones como vieram).
- **Filtro**: status = "ID status orçamentos" com "Importar orçamentos", ou status = "ID status pedidos" com
  "Importar pedidos" ou "Atualizar orçamentos para pedidos".
- **Já importado** (`cad_orca.DEMANDER = 'S'` e `COD_EXTERNO` = número): faturado → nada; status de pedido + orçamento
  em aberto + "Atualizar orçamentos para pedidos" → regrava como pedido com o status de conversão da empresa; cancelado
  + "Atualizar para cancelado" → cancela.
- **Novo**: cliente pelo código da Demander ou CPF/CNPJ (sem ele, erro); endereço de entrega do cliente (ou o
  principal); vendedor, condição de pagamento, forma de pagamento (tipo de recebimento), tabela de preço (ou a padrão) e
  produto pelo código do SAX — sem eles, erro; transportadora do cliente (com a opção; sem ela, erro) ou a do pedido;
  status pelo tipo de pedido (`demander_tipo_pedido`) ou o padrão; centro de custo e setor dos parâmetros; observações
  nos campos escolhidos; itens com o desconto (unitário sem desconto − com desconto); "Separar automaticamente" grava a
  quantidade separada; parcelas pela forma de pagamento, a partir da data da importação.
- **Erro do desktop**: decide entre pedido (AI) e orçamento (EA) comparando o **tipo de pedido** com o "ID status pedidos".
- **Faturamento** (`faturamento_pedido_demander`): pedido aprovado é faturado (e transmitido com `FATURAR_TRANSMITIR`);
  falha vira aviso de fulfillment.

## Pronta entrega (ServiceAPI)

`POST /sax/demander/ws-pronta-entrega` (Basic auth do `parametro_api_sax`), corpo `{ "arquivo": [linhas] }`: importa o
pedido (sem ler a Demander), fatura e responde `{ retorno: 'NFOK' | 'PEDIDO n IMPORTADO E NÃO FATURADO', xmlnfe,
codclientezada }`.

## Banco (revisão de 19/12/2026, bases do 241)

- `principal.integracao_demander` (uma linha por empresa, FK para `empresas` com cascade), `demander_tipo_pedido`
  (FK para a integração e `tipos_pedidos`), `faturamento_pedido_demander` (FKs para empresa, transação, série, plano).
- `cad_orca.DEMANDER` / `DEMANDER_ID`, `COD_EXTERNO` (com índice); `publico.cad_clie.DEMANDER_ID` (sem índice).
- Nenhuma empresa repetida, nenhum tipo de pedido repetido, nenhum vínculo órfão nos parâmetros. Pedidos com o mesmo
  número na eletran2015 (43) são pares faturado + reprovado do mesmo pedido, não importações repetidas.

## Uso (bases do 241, dez/2026)

| Base | Pedidos | Situação |
|---|---|---|
| eletran2015 | 25.428 (~470/mês) | ativa e automática; só orçamentos, sem faturamento automático |
| vodot | 565 | ativa e automática |
| rem, revtex, titanium | 10–14 | pouco uso |
| jbalimentos, nartele, segundos2016 | 1–18 | parada; jbalimentos é a única com faturamento |
