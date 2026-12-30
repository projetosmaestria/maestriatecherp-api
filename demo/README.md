# Ambiente de demonstração do SAX Web

Bancos, API e front **só com dados fictícios**, usados para os prints dos posts de ajuda da wiki
(<https://www.xkeysti.com.br/wiki/>). A base de testes `engepad_*` é cópia de dados de um cliente e
**nunca** deve aparecer em print: tudo o que é capturado para a wiki sai deste ambiente.

| Peça | Onde | Observação |
|---|---|---|
| Bancos | `demo_principal`, `demo_publico`, `demo_financeiro`, `demo_xlog`, `demo_producao`, `demo_sped_efd` (MySQL do container `mysql56`) | mesma estrutura dos `engepad_*` (tabelas, views, triggers e rotinas) |
| API | `http://localhost:3030` (`DB_PREFIX=demo`, rotinas agendadas desligadas por `demo/sem-cron.js`) | log e PID em `$TMPDIR/saxweb-demo/` |
| Front | `http://localhost:8095` (container `saxweb-demo`) | aponta para a API 3030 |
| Empresa | **Comercial Exemplo Ltda** — "Exemplo Materiais de Construção", CNPJ 11.222.333/0001-81, Maringá/PR | comércio de materiais de construção e ferragens |
| Usuário dos prints | **Demonstração** (código 1, supervisor) — login `Demonstração`, senha `Demo@2026` | |

## Como recriar tudo

```bash
cd /Users/rodneyfarias/api
demo/recriar.sh          # = criar_bancos.sh + subir.sh + node demo/gerar_dados.js (≈ 40 s)
```

Passo a passo, se preferir:

1. `demo/criar_bancos.sh` — apaga e recria os bancos `demo_*` copiando **só a estrutura** dos `engepad_*`
   (`mysqldump --no-data --routines --triggers`, trocando `engepad_` por `demo_` no DDL, sem `DEFINER`
   e sem `AUTO_INCREMENT`) e, no fim, chama `demo/copiar_catalogos.sh`. É idempotente e pode ser rodado
   sempre que a estrutura de `engepad` mudar (tabela nova, coluna nova, catálogo de permissões novo).
2. `demo/subir.sh` — (re)inicia a API demo na porta 3030 (com a Conciliadora simulada na 3099) e recria o container `saxweb-demo` na porta 8095.
   Precisa ser rodado **depois** de `criar_bancos.sh` (as conexões da API apontam para os bancos apagados).
3. `node demo/gerar_dados.js` — grava os dados fictícios. Recusa rodar se os bancos já tiverem dados.

Credenciais: os scripts leem `DB_USER`, `DB_PASSWORD` e `SECRET` do `.env` da API — nenhuma senha fica
gravada em `demo/`. O usuário `xkey` já tem `ALL PRIVILEGES ON *.*`; se em outro ambiente ele não tiver
acesso aos `demo_*`, `criar_bancos.sh` para e mostra o `GRANT` a rodar com o root do container
(`MYSQL_ROOT_PASSWORD` do `mysql56`).

O gerador usa semente fixa: rodar de novo sobre bancos recém-criados gera exatamente os mesmos registros
(conferido comparando todas as tabelas, fora as colunas de data/hora). As datas de títulos, lançamentos e
do extrato são relativas a hoje; para fixá-las use `DEMO_DATA_BASE=2026-10-28 node demo/gerar_dados.js`.

### Front: endereço da API

O JS das telas chama a API pelo endereço fixo em `public/dist/js/api_config.js` (`localhost:3010`, base
engepad), não pelo `API_URL` do container. `subir.sh` gera uma cópia desse arquivo com `localhost:3030`
em `$TMPDIR/saxweb-demo/api_config.js` e a monta por cima do original **só no container `saxweb-demo`**
(`-v ...:/var/www/html/public/dist/js/api_config.js:ro`). O arquivo versionado não muda. Na conferência,
nenhuma requisição das 30 telas foi para a porta 3010.

## Sessão logada (prints)

```bash
demo/sessao.sh                 # gera um SID e grava a sessão do supervisor "Demonstração"
demo/sessao.sh <SID> 3 2       # SID escolhido, colaborador 3 (Rafael, sem supervisor), módulo Compras
```

* Use o cookie `ci_session=<SID>` em `http://localhost:8095` (navegador, `curl -b`, Chrome headless).
  O SID precisa ter **40 caracteres hexadecimais** (`openssl rand -hex 20`); com outro tamanho o
  CodeIgniter descarta a sessão e redireciona para o login.
* O JWT é gerado na hora com o `SECRET` do `.env` (`node demo/token.js [codigo]`); o token de aplicação
  (`token-api-sax`) é lido de `demo_principal.parametro_api_sax`.
* Módulos: 1 Vendas, 2 Compras, 3 Financeiro, 9 PPCP, 11 Parâmetros (troque abrindo `/modulos/ID`).
* Também dá para entrar pela tela de login com o apelido e a senha `Demo@2026`: `Demonstração` (supervisor), `Carla Menezes`, `Rafael Tavares`, `Juliana Prado` ou `Marcos Antunes` (apelidos com nome e sobrenome desde 01/11/2026, para os prints).

### Colaboradores fictícios (`demo/dados/colaboradores.js`)

| Código | Nome | Login | Supervisor | Permissões (para os prints de "Acesso Negado") |
|---|---|---|---|---|
| 1 | Demonstração | Demonstração | Sim | todas |
| 2 | Carla Menezes Duarte | Carla Menezes | Não | consulta clientes e produtos, inclui clientes |
| 3 | Rafael Tavares Lima | Rafael Tavares | Não | fornecedores e produtos (consultar, novo, alterar); PPCP: ordens de produção só as dele (424.01, 424.04, 400.01, 400.08, sem 400.12, `dados/ppcp.js`) e Ajuste de empenho só consulta (1038.01; Gravar, Incluir componente, Registrar perda e Imprimir mostram o aviso — `dados/ppcp_empenho.js`, OPs `L-2611-EMP`/`L-2611-EMPE` são dele). Sessão no PPCP: `demo/sessao.sh <SID> 3 9` |
| 4 | Juliana Prado Nogueira | Juliana Prado | Não | bancos, contas movimento, plano financeiro, conciliação (consultar); Clientes > Alterações dinâmicas (1012.01) e alterar clientes, sem 001.14 e 001.18 (`dados/clientes_alteracao.js`); Contas a receber: só os próprios títulos e alteração dinâmica com 153.01 sem 153.02 nem 141.03/.04/.05 (`dados/receber_alteracao.js`, títulos `RAD-`); Pagamentos: consulta (115.01, 115.23) e alteração dinâmica com 152.01 sem 143.03/.04/.05 (`dados/pagar_alteracao.js`, títulos `PAD-`) |
| 5 | Marcos Antunes Ribeiro | Marcos Antunes | Não | consulta veículos, motoristas e caixas/carrinhos; consulta todos os recebimentos (102.01, 102.14, 102.39, 141.07, 154.01) sem a 153 — o botão "Alterar" e o menu "Alteração dinâmica" mostram o "Acesso Negado" (`dados/receber_alteracao.js`); consulta os pagamentos (115.01, 115.23) sem a 152, com o mesmo "Acesso Negado" na alteração dinâmica dos pagamentos (`dados/pagar_alteracao.js`) |

Permissão que não existe no catálogo copiado é ignorada com aviso (o catálogo vem de `engepad`).

## O que tem dentro

Gravado **pelos endpoints da API demo** (assim cada registro tem histórico real de inclusão em
`demo_xlog.log_alteracao`, e alguns têm alterações — inativação, troca de nome, de preço etc. — para a seção
"Histórico de alterações" mostrar linhas "Alterado"):

| Tela | Registros | Observação |
|---|---|---|
| Unidades de medida | 20 | 1 inativa |
| Marcas (produtos) | 20 | 1 inativa |
| Categorias | 15 | 1 inativa |
| Grupos de produtos | 20 | com categoria; 1 inativo |
| Subgrupos | 51 | ligados aos grupos; 1 inativo |
| Características de grade | 15 | cor, voltagem, tamanho, bitola etc., com valores |
| Grades | 16 | 89 variações (produtos da grade); 1 inativa |
| Produtos | 40 simples (+89 das grades) | grupo, subgrupo, marca, categoria, NCM, unidades, preços varejo/atacado; 1 inativo |
| Regiões | 15 | |
| Sub-regiões | 20 | com região, vendedor e cidades (IBGE) |
| Redes e grupos | 15 | 2 com centro de custo; 2 inativas |
| Clientes | 40 | 24 pessoas físicas e 16 jurídicas, com sub-região, vendedor, rede e contatos; 5 inativos |
| Fornecedores | 30 | indústrias, distribuidoras, prestadores; 3 inativos |
| Marcas de veículos | 15 | |
| Modelos de veículos | 26 | |
| Veículos | 15 | placas Mercosul fictícias; 2 de transportadora parceira |
| Tipos de veículo e previsão de viagem | 3 tipos + 1 orçamento | CARRETA LS (R$ 17/km), TRUCK (R$ 12,50/km) e VANDERLEIA inativa; capacidade do cimento e da argamassa; orçamento do cliente 2 CIF a 110 km com 3 carretas + 1 truck; veículos 1 (carreta) e 2 (truck) com tipo; pedido aprovado do cliente 3 FOB com 1 truck e a placa do truck, itens separados (faturar em duas notas: a 2ª passa do previsto). Sozinho: `node demo/dados/previsao_viagem.js` |
| Motoristas | 15 | CPF/CNH fictícios, ligados aos veículos; 1 com CNH vencida |
| Tipos de pedido | 15 | compras/vendas; 1 inativo |
| Transações | 18 | 2 modelos (por SQL, ver abaixo) + 16 copiadas deles pela API; 2 inativas |
| Status | 15 | cores e ordem; 2 inativos |
| Caixas / carrinhos | 15 | 1 em manutenção, 1 inativo |
| Grupos de usuários | 12 | com permissões; 1 inativo |
| Bancos | 322 | catálogo FEBRABAN copiado; 3 alterações para o histórico (1 inativado) |
| Plano financeiro | 42 | hierarquia receitas/custos/despesas/impostos; 1 inativo |
| Variáveis de DRE | 15 | se as tabelas do DRE existirem na origem; 1 inativa |
| Modelos de DRE | 3 | blocos de contas, variável e fórmula; 1 inativo |
| Textos dos documentos e notificação de tarefas | 3 textos + 2 modelos | declaração, recibo e holerite da empresa 1 (termo e empresa 2 sem texto); índice dos produtos em 1 com os produtos 3, 5 e 8 indexados (`dados/textos_documentos.js`) |
| Log de usuário | ≈ 580 | todas as inclusões e alterações acima |

Gravado **por SQL** (não há endpoint de inclusão; `demo/dados/base.js` e `financeiro.js`):

| Dado | Registros |
|---|---|
| Empresa (filial 1) | 1 |
| Colaboradores e permissões | 5 / 37 |
| Centros de custo, setores, séries | 6 / 3 / 3 |
| Tabelas de preço, formas de pagamento, tipos de recebimento | 3 / 6 / 6 |
| Transações modelo (a API só cria transação copiando outra) | 2 |
| Contas movimento (enquanto a API não conseguir gravar — ver "Problemas conhecidos") | 15 |
| Contas a receber / a pagar | 45 / 35 |
| Lançamentos de conta (recebimentos, pagamentos, tarifas, transferências, caixa) e baixas | 62 |
| Saldo de estoque por setor (Loja / Depósito), só para a coluna Estoque da listagem de produtos | ≈ 190 |

**Conciliação bancária**: lançamentos antigos já conciliados, os dos últimos 10 dias não conciliados, e
títulos em aberto. `demo/extrato_exemplo.ofx` (Banco do Brasil, agência 3456-7, conta 45678-9 — a conta
movimento 4) é gerado junto e é coerente com esses dados: importado na tela, 8 transações casam com
lançamentos/títulos e 3 ficam sem par (tarifas e rendimento), para mostrar os dois casos.

**Editora** (`demo/dados/editora.js`, pela API, com histórico): 4 mídias (Áudio (podcast) sem uso; Impresso também nas
edições do jornal, por SQL), 7 periodicidades, 4 tipos de
periódico e 5 periódicos — Revista Casa & Obra com 4 planos de assinatura, Jornal do Construtor, Revista Jardim Vivo
inativa, Anuário de Fornecedores como serviço e Revista Arquitetura Hoje. As duas primeiras ganham edições (por SQL),
o que bloqueia a exclusão (409, "inative"). Sozinho: `node demo/dados/editora.js --limpar`. Sessão no módulo:
`demo/sessao.sh <SID> 1 10`.

**Contratos e direitos autorais da Editora** (`demo/dados/editora_contratos.js`, depende de `editora.js` e
`faturamento.js`): 3 autores fictícios com percentual nas edições, transação de venda, 6 contratos da
empresa 1 (em aberto; autorizado; faturado em parte com parcela vencida; todo faturado; cancelado; com
produto avulso e serviço), uma apuração, um lote com 9 comissões não finalizado e os parâmetros gerais. Notas, apuração
e comissão são gravadas pela API. Sozinho: `node demo/dados/editora_contratos.js --limpar`.

**Conciliadora (cartões)** (`demo/dados/conciliadora.js`, pela API, com histórico): integração da empresa 1
ativa (URL real, token e senha fictícios, ID 4321, estabelecimento "Loja Centro", margem alterada de 0,05 para
0,10), fornecedor "Paga Fácil Adquirente", contas de taxa e antecipação no Banco do Brasil (conta 4, completa)
e no Sicredi (conta 5, **sem plano de antecipação**), e 6 cartões — um deles (Maestro débito, Sicredi) marcado
para integrar **sem meio de captura**, para o quadro "O que falta configurar" mostrar pendências. A API demo
chama o simulador `demo/conciliadora_simulada.js` (porta 3099, subido por `subir.sh`, variável
`CONCILIADORA_URL_SIMULADA`) no lugar da Conciliadora: ele aceita só o token fictício e responde meios de
captura, produtos e os pagamentos de `demo/conciliadora_pagamentos.json` (filtrados por RefoId e data de
pagamento, com `$top`/`$skip`/`$count`). Sozinho: `node demo/dados/conciliadora.js --limpar`.

**Conciliação de cartões (prévia)** (`demo/dados/conciliadora_previa.js`, por SQL): 28 vendas no cartão nos
últimos dias (título `CV-…`, `cartao_mvtos` e `contas_cartoes`) e os pagamentos correspondentes gravados em
`demo/conciliadora_pagamentos.json` (fora do git) para o simulador. Casos da tela Financeiro > Conciliação de
cartões: 21 prontos (3 com o NSU com zeros à esquerda no SAX; 1 do Sicredi com antecipação, pendente pelo plano
de antecipação; 1 com o título sem plano financeiro), 2 em atenção (diferença de R$ 2,50 e dois lançamentos
possíveis), 2 não localizados e 3 já baixados num lote de conciliação gravado. Sozinho:
`node demo/dados/conciliadora_previa.js --limpar`.

**Conciliação de cartões pela planilha da Iugu** (`demo/dados/conciliacao_iugu.js`, por SQL): conta movimento "Iugu", 13 faturas
com todos os casos da tela, a tarifa mensal e um saque. A planilha para importar fica em `demo/iugu_movimento.xls` (gerada; não é
versionada). Repor depois de conciliar: `node demo/dados/conciliacao_iugu.js --limpar`.

**Teste dourado dos impostos** (`demo/dados/fiscal_dourado.js`, por SQL; `docs/fiscal/09_teste_dourado.md`): empresas
11 (SP, regime normal, desconto explícito), 12 (SP, Simples, alíquota mensal) e 13 (SP, desconto implícito), cópias da
filial 1 com transações 901 (venda) e 902 (devolução de venda) que calculam tributos; clientes 9001–9008 (SP, MG e RJ,
contribuintes e não contribuintes) e produtos 9001–9010, todos **inativos** para não aparecerem nos prints; regras com a
descrição "Teste dourado: …" (ICMS e IBS/CBS só para emitente de SP; IPI, FCP e PIS/COFINS só para esses produtos) e a
nota de origem 99001 para a devolução. Nas listagens do demo esses registros só aparecem com o filtro de inativos. O teste
(`npm run test:dourado`) recria esses dados a cada execução. Sozinho: `node demo/dados/fiscal_dourado.js [--limpar]`.

**Apuração do ICMS, do NCM e do PIS/COFINS** (`demo/dados/apuracao_fiscal.js`, por SQL): 16 notas da empresa 1 no mês anterior à data
base (a competência com que a Apuração do ICMS abre), marcadas com `OBSERVACOES = 'Demo apuração fiscal'`, com o ICMS por item
em `mvto_tributos`: compras 1.102 (19 %) e 2.102 (12 %), uso e consumo 1.556 sem crédito, devolução 1.202, CT-e de frete
1.353 (transação 12, valores do cabeçalho), vendas 5.102 com item isento (CST 040), 6.102, 5.405 com ST, bonificação 5.910
e uma venda sem impostos por item (ICMS só no total da nota), que mostra o aviso de rateio. Cria as regras de CFOP que
faltavam (E 353, E 556, S 405, S 910 e S 933, com `APLICACAO` igual à marca). O saldo do mês fica devedor (a recolher).
Os itens levam também PIS e COFINS no regime não cumulativo (1,65 % e 7,6 %): vendas com CST 01, ST com alíquota zero
(06), bonificação em outras saídas (49), compras com crédito (50) e uso e consumo sem crédito (70); a compra 2.102 grava só
a base combinada (`BASE_PIS_COFINS`) e a venda sem impostos por item mostra o aviso da Apuração do PIS/PASEP e da COFINS.
Sozinho: `node demo/dados/apuracao_fiscal.js [--limpar]`.

**Livro fiscal** (`demo/dados/livro_fiscal.js`, por SQL): no mês anterior à data base (o período com que os registros de
entrada e de saída abrem), três notas da empresa 1 marcadas com `OBSERVACOES = 'Demo livro fiscal'`: CT-e de frete 1.353
(transação 12, valores do cabeçalho, ICMS 12 %), nota complementar de ICMS (transação 17) e uma venda cancelada (só aparece
com a situação "Canceladas" marcada, fora dos totais). As demais notas do período vêm do faturamento, dos serviços e das
compras. Sozinho: `node demo/dados/livro_fiscal.js [--limpar]`.

**Avaliação de fornecedores (IQF)** (`demo/dados/avaliacao_fornecedores.js`, por SQL; `docs/avaliacao_fornecedores.md`): liga a
avaliação (`parametros_web`, início há ~14 meses), liga grupos às categorias (Insumo crítico: cimento, tubos, fios e disjuntores;
Material de consumo: tintas, parafusos e EPI; Serviço: instalação e montagem) e grava 63 pedidos de compra dos últimos 12 meses com a
nota de entrada ligada ao pedido, conferências do recebimento (avarias e item fora do pedido), uma devolução, duas cotações (referência
de preço), notas avulsas da Norte Paraná (referência "último preço pago" da tinta 3,6 L), notas manuais e ocorrências. No fim chama
`POST /avaliacao_fornecedor/recalcular` e espera. Resultado: Brilho Elétrica **A** (inclui um pedido sem previsão válida e um elogio),
Fixapro e Mãos à Obra **B** (serviços, com um atraso justificado como da empresa e uma reclamação), Tintas Aurora e Hidrotec **C**
(atrasos, parciais, devolução, avaria, divergência de preço, item fora do pedido, não conformidade média), Protege EPI **D**, Luminar
**em observação** (2 recebimentos) e Construmax Atacado **D** por fraude (indicadores de classe A). Reexecutável (marca
`demo:avaliacao`). Sozinho: `node demo/dados/avaliacao_fornecedores.js [--limpar] [--sem-calculo]`.

**Conferência do recebimento** (`demo/dados/conferencia_recebimento.js`, pedidos por SQL e conferências pela API;
`docs/conferencia_recebimento.md`): quatro pedidos de compra aprovados (marca `demo:conferencia`) com previsão perto de hoje:
Norte Paraná (não conferido: cimento, lâmpada com o código da caixa com 12 do fornecedor, parafuso, argamassa com lote e
furadeira com série), Ferragens Âncora (conferido em parte pelo Marcos Antunes no aplicativo, sessão aberta, avaria com foto
fictícia), Hidrotec (leitura do tubo de 40 mm registrada como fora do pedido) e Cimentex (encerrado com falta de argamassa).
O Marcos (5) recebe a 028.09 sem a 028.10; a conferência às cegas fica desligada. Reexecutável. Sozinho:
`node demo/dados/conferencia_recebimento.js [--limpar]`.

**Imposto de renda** (`demo/dados/imposto_renda.js`, aluguéis e repasses por SQL, ordens IRPF e geração pela API; telas
Imobiliária > Imposto de renda > Consulta imposto de renda e Informe de rendimentos): no ano-calendário passado, quatro imóveis
"Demo 90x" da empresa 1 com aluguel faturado (ordens "Demo IRPF - aluguéis MM/AAAA"), título a receber pago e ligado ao movimento
e o repasse pago ao proprietário (ordens "Demo IRPF - repasse MM/AAAA"): Loja 901 (Rogerio Almeida Fontes, desconto de
pontualidade, também novembro e dezembro do ano anterior), Sala 902 (Helena Prado Martins, I.R. retido pelo locatário; em maio a
**empresa assume** o I.R.), Loja 903 (aluguel **não repassado**, na Dimob da empresa: o fornecedor "Comercial Exemplo Ltda" com o
CNPJ da empresa 1 — o equivalente ao proprietário 1 da Ingá) e Sala 904 (aluguel de março **pago em duas parcelas**, entra em
abril). O cliente "Comercial Exemplo Ltda" (mesmo CNPJ) é o locatário dos meses em que a empresa assume. Ordens IRPF da empresa 1
nos dois anos (movimento **gerado pela API**, com o histórico) e da empresa 2 no ano passado, sem movimento. A nota de serviço da
taxa de administração de cada repasse (série SV, em nome do proprietário, cadastrado também como cliente) aparece nas notas
fiscais da **Consulta Dimob**; na Sala 902 o par ficou com a empresa (maio) e os outros 11 meses são de **outro locatário** sem par
próprio. A Loja 905 (outubro a dezembro) tem um locatário com nome de mais de 60 letras, de Cascavel (fora da tabela de municípios
do **arquivo da Dimob**), e a empresa 1 tem o código do município da Dimob (7691). Rafael (3) sem as permissões 458, 461 e 462. Reexecutável: `node -e "require('./demo/dados/imposto_renda').gerar({avisos:[],contagem:{}}).then(()=>process.exit())"`
(API demo no ar).

**Preço de venda no orçamento** (`demo/dados/precos_venda.js`, por SQL; `docs/vendas_orcamento_comparacao/decisoes.md`,
etapa 2): Heitor (10) com 5% de desconto e 4% no cimento (desconto do produto para o cliente), Sabrina (11) com 2% de
acréscimo e fator 1,10, Hidráulica Gota Certa (12) com 3%; promoção da argamassa AC-I com preço mínimo de R$ 16,80;
cal hidratada indexada (índice 5,40) e tintas com desconto máximo de 5%; liberação do supervisor ligada. O Marcos (5)
recebe 017.03, 017.05 e 017.06 sem 017.14, 017.36 e 017.61 (unitário bloqueado e liberação pelo supervisor
`Demonstração`). Reexecutável: `node -e "require('./demo/dados/precos_venda').gerar({contagem:{}})"`.

**Retrabalhos (PPCP)** (`demo/dados/retrabalhos.js`, pela API, com histórico; `docs/retrabalhos/decisoes.md`): custo da hora
de mão de obra da empresa 1 (R$ 78,50, Empresas > Parâmetros da empresa > "PPCP: retrabalhos"), as 6 classificações iniciais,
"Fornecedor externo" e "Montagem em campo" (inativa); retrabalhos dos pedidos de comunicação visual `PVC-20x` (Instalação
resolvido com diária da equipe, Transporte enviado, Expedição aberto com duas fotos, Projetos alterado, Comercial em produção e
Produção resolvido há mais de um mês) e da serralheria `OPD-101` com OPs de retrabalho (lote `RET-<código>`): a da grade
apontada (2h30) e com o material usado (custos completos; excluir o retrabalho → 409) e a da porta sem movimento (pode ser
excluído); duas linhas da planilha antiga importadas (`PLAN-0001` e `PLAN-0002`). Rodar depois de `previsao_carregamento.js` e
`ppcp_ordem_producao.js`. Sozinho: `node demo/dados/retrabalhos.js` (refaz só o que ele criou).

**SPED Fiscal** (`demo/dados/sped_fiscal.js`, depois do espelho fiscal; `docs/sped_fiscal/tela.md`): o mês passado da empresa 1
pronto para gerar, tudo fictício — IBGE das empresas 1 e 2, contador da empresa 1 com CPF gerado, endereço e município,
séries 55/65 com o modelo fiscal (`MOD_SINTEGRA`) igual ao modelo, notas do mês com chave marcadas como autorizadas
(canceladas como canceladas) e o CFOP do cabeçalho pelo primeiro item, no faturamento e no espelho (sem criar diferença),
códigos de receita fictícios das obrigações (E116 1015, E250 1023, E316 DIFAL 1031 e FCP 1040) e dias de vencimento (12, 9 e
15); cinco regras de crédito pela API (compra para revenda credita só o ICMS, devolução alterada para creditar ICMS e IPI,
uso e consumo sem crédito e com o CFOP fora da transação, com aviso) e quatro indicadores de benefício (um alterado); a
original do mês gerada pela API e marcada como transmitida (recibo fictício) e um substituto concluído. Reexecutável (não
duplica). Sozinho, com a API demo no ar: `node demo/dados/sped_fiscal.js` (`DEMO_API` para outra porta).

**SPED PIS/COFINS** (`demo/dados/sped_contribuicoes.js`, depois do SPED Fiscal; `docs/sped_contribuicoes/04_tela.md`): outra pessoa
jurídica, "Metalúrgica Exemplo" (empresas 31 e 32, lucro real), porque o arquivo junta as empresas da mesma raiz do CNPJ e as
de 1 a 22 têm regimes diferentes. Dois meses de notas, contas, naturezas, saldo inicial e lançamentos; o primeiro mês sai
transmitido e o mês passado fica pronto para gerar.

**SAX PDV** (`demo/dados/pdv.js`; frente de caixa do SAX Separação): transação 52 "Venda a consumidor no PDV (NFC-e)" com
CFOP 5.102, ICMS 19,5 % e PIS/COFINS só para ela; a empresa 1 emitindo NFC-e pelo SysNF simulado (`demo/sysnf_simulado.js`,
porta 3049, subido por `subir.sh`) e com a venda sem conexão ligada; estações `CAIXA-TESTE-01` (NFC-e, série 2, venda
offline) e `CAIXA-TESTE-04` (não fiscal, série 3), as duas no caixa 1. No SAX Separação, rode com `COMPUTERNAME=CAIXA-TESTE-01`
para usar a estação de NFC-e. Reexecutável; `node demo/dados/pdv.js --limpar` desfaz.

**Cadastro de CT-e** (`demo/dados/cte_cadastro.js`; tela Vendas > CT-e > Novo CT-e): transações 57 (gera financeiro, filiais 1 e 2) e 58
(sem financeiro, filial 2), série 36 da filial 1, RNTRC em `param_cte`, regras de CFOP (352, 353 e 932), serviços de frete e regras
de ICMS (PR → PR 12%, PR → outras com redução, Simples na filial 2), PIS/COFINS e IBS/CBS do CT-e. Pode rodar de novo. Para a subcontratação e o redespacho, use em "XML do CT-e
anterior" os arquivos fictícios `demo/cte_anterior_subcontratacao.xml` e `demo/cte_anterior_redespacho.xml`; para complementar e substituir,
use os CT-e autorizados da filial 2.

**CT-e em lote a partir das notas** (`demo/dados/cte_lote_notas.js`; tela Vendas > CT-e > Gerar das notas): NF-e 71501 a 71510 da empresa 1,
de hoje e de ontem; use a empresa 2 como transportadora. A 71501 e a 71502 são do mesmo cliente (juntar), a 71505 tem unidade que o CT-e não
aceita e a 71506 tem frete por conta de terceiros. Rodar de novo traz as notas para as datas atuais; para liberar as já usadas, cancele o CT-e.

**CT-e pelo SysNF** (`demo/dados/cte_emissao.js`; tela Vendas > CT-e): a filial 2 (Exemplo Londrina) emite CT-e rodoviário pelo
SysNF em homologação, com a série 57 e o RNTRC fictício, e doze CT-e: 501 e 504 a 506 prontos para transmitir (o 504 com o
tomador "outros"; o 505 com dois títulos em aberto, que o cancelamento exclui; o 506 com o título recebido, que impede o
cancelamento), 502 com pendências, 503 rejeitado e 507 autorizado sem o XML guardado (o e-mail pede "Recuperar XML"); 508 a 511 prontos e 512 com pendências, para a transmissão em lote. Os e-mails da
filial 2 vão para o SMTP de teste em 127.0.0.1:2525 (suba um servidor falso nessa porta; nada sai da máquina). Reexecutável. O `sysnf_simulado.js` (porta 3049) **não tem as rotas de CT-e**: para
transmitir, cancelar ou enviar carta de correção, suba o SysNF de verdade com `SEFAZ_MODO=simulado` e um certificado de teste para o CNPJ da filial 2, e gere os dados
com `PORTA_SYSNF_CTE=<porta>`. Sem isso a listagem, a prévia e a lista de pendências funcionam; a transmissão, não.

**Carta de correção pela chave** (`demo/dados/carta_correcao.js`; tela Venda e Faturamento > Faturamentos, seta ao lado de "Transmitir"): a filial 4 passa a emitir
NF-e pelo `sysnf_simulado.js` (`PORTA_SYSNF=<porta>`, se não for a padrão) e ganha a NF-e 88201, que está no SAX. O script mostra as chaves de teste; a situação de cada uma na SEFAZ simulada se
define com `POST /_simular/carta`. `--limpar` desfaz.

**DC-e pelo SysNF** (`demo/dados/dce.js`; faturamento > Mais ações > Declaração de conteúdo eletrônica): empresa 1 em homologação, nota 99263 pronta para
transmitir e 99266 sem o CEP do destinatário. O `sysnf_simulado.js` não tem as rotas da DC-e: suba o SysNF de verdade com `SEFAZ_MODO=simulado` na porta 3049.

**MDF-e pelo SysNF** (`demo/dados/mdfe_emissao.js`; tela Venda e Faturamento > MDF-e): a mesma filial 2 emite MDF-e rodoviário em homologação, série do modelo 58: 901 pronto (carga
própria com duas NF-e), 902 pronto (prestador com um CT-e: CIOT, NCM, seguro e pagamento em duas parcelas), 903 com pendências, 904 rejeitado e já corrigido, 905 autorizado e 906 encerrado
com o XML guardado, 907 autorizado sem o XML e 908 pendente. Reexecutável; rode depois do `cte_emissao.js`, que grava os documentos da filial só com "cte". Como no CT-e, a transmissão e o
DAMDFE precisam do SysNF de verdade com `SEFAZ_MODO=simulado` (`PORTA_SYSNF_MDFE=<porta>` troca o endereço). No modo simulado a consulta na SEFAZ volta sempre "desconhecida" e não muda nada.

## O que foi copiado de engepad (só catálogos)

`demo/copiar_catalogos.sh` copia apenas tabelas públicas ou técnicas, sem dados de empresa ou pessoa:

| Banco.tabela | Por quê |
|---|---|
| publico.estados, municipios, paises | IBGE/BACEN — cidades e UF dos cadastros |
| publico.class_fiscal, cad_cest, ibpt | NCM, CEST e IBPT (produtos) |
| principal.camex | lista Camex (Vendas > Tributações > Tabela Camex) |
| publico.cad_ativ | CNAE |
| publico.cad_anp, lista_servicos, lista_servicos_nbs, fundo_combate_pobreza | tabelas fiscais oficiais |
| publico.bancos | lista FEBRABAN (tela Bancos e contas movimento) |
| publico.modulos_sistema, formularios, webservice_tabela, webservice_campo | catálogos técnicos do SAX |
| principal.permissoes_modulo, permissoes_item, permissoes_funcoes | catálogo de permissões (inclui os códigos 1000+ do SAX Web) |
| principal.pag_ini_usuario | páginas iniciais possíveis |
| principal.parametro_api_sax | tokens de aplicação do header `token-api-sax` (o front usa o do seu `api_config.js`/`.env`) |
| principal.parametros | parâmetros técnicos do sistema (sem dados de empresa; os caminhos de pasta e a data de backup são limpos) |
| principal.classificacao_tributaria_ibscbs, situacao_tributaria_ibscbs, codigos_nfse_nac | reforma tributária / NFS-e nacional |
| principal.versao_sax | versões do SAX |
| principal.plano_contabil_receita | plano de contas referencial da Receita Federal (catálogo oficial, igual em todas as bases; tela Contábil > Plano contábil Receita Federal) |

Não há tabela de CFOP, CST/CSOSN separada no banco (vêm fixos no sistema). Nenhuma tabela de cadastro,
movimento, log ou configuração de empresa é copiada (`empresas`, `param_nfe`, `cad_*` de pessoas, etc.).
Na conferência, nenhum nome de cliente, fornecedor, produto, colaborador ou empresa de `engepad` apareceu
nas 30 telas (só coincidências genéricas: nomes de bancos do catálogo, de estados e "Taxa de entrega").

## Como acrescentar dados para uma tela nova

1. Se a tela usa uma tabela nova, rode `demo/criar_bancos.sh` depois que o script SQL dela for aplicado em
   `engepad` (a estrutura vem de lá). Se for um catálogo oficial/técnico, inclua a tabela na lista de
   `copiar_catalogos.sh` com o motivo.
2. Acrescente a geração no módulo do assunto em `demo/dados/` (`produtos.js`, `pessoas.js`, `logistica.js`,
   `vendas.js`, `financeiro.js`) ou crie um módulo e inclua-o em `ETAPAS` de `gerar_dados.js`:
   * grave pelo endpoint da API (`await u.api('POST', '/rota', corpo)`) com o mesmo corpo que o
     formulário da tela envia; depois faça 1 ou 2 `PUT` para o histórico ter "Alterado";
   * use os sorteios de `dados/util.js` (`u.escolher`, `u.inteiro`, `u.cpf()`, `u.cnpj()`, `u.celular()`,
     `u.emailDe()`, `u.dia(n)`) — nunca `Math.random()`, para o resultado continuar reproduzível;
   * nomes fictícios mas naturais, e-mails `@exemplo.com.br`, telefones `(44) 9xxxx-xxxx`, textos em
     maiúsculas e minúsculas como um usuário digitaria; deixe alguns inativos para os filtros;
   * o que não tiver endpoint vai por `u.inserir(banco, tabela, linhas)`;
   * registre a quantidade em `ctx.contagem` (aparece no resumo do fim).
3. `demo/recriar.sh` e confira a tela em `http://localhost:8095` com a sessão de `demo/sessao.sh`.

## Problemas conhecidos (encontrados ao montar o ambiente)

* **Contas movimento**: o model da API (`models/financeiro/contas_movimento.js`) tem as colunas
  `OPEN_FINANCE`, `OPENFINANCE_HASH` e `OPENFINANCE_ID`, que não existem em `ct_mvto` de `engepad`
  (e não há script SQL que as crie). Por isso `GET /contas_movimento` responde 500 — a listagem de Contas
  Movimento fica vazia e o filtro de contas da Conciliação não carrega, **também na base engepad** — e o
  `POST` falha. O gerador grava as contas por SQL (sem histórico) enquanto isso; quando a estrutura for
  corrigida em `engepad`, `recriar.sh` passa a gravá-las pela API. Além disso, o `POST` exige campos que
  a tela não envia (`saldo_sistema`, `saldo_conciliado`, `impressora`, `negrito`), e o gerador os manda.
* **Fornecedores (visualização)**: erro de JS "Unexpected end of JSON input" ao abrir um fornecedor — as
  consultas de vínculos zerados (`/tipo_recebimento/0`, `/centro_custo/0`… em `providers/form/*.js`)
  recebem resposta vazia. Não impede o uso da tela.
* **Transações**: a API só cria transação copiando uma existente (`duplicar_de`); as duas transações modelo
  da base demo são gravadas por SQL com as configurações fiscais padrão.

## Arquivos

| Arquivo | Para quê |
|---|---|
| `publicar_demo.sh` | copia o `demo_*` com os dados para outro prefixo e servidor (acesso de teste de fora); não limpa senhas nem tokens |
| `recriar.sh` | recria tudo (bancos, API, front e dados) |
| `criar_bancos.sh` | estrutura dos `demo_*` a partir dos `engepad_*` + catálogos |
| `copiar_catalogos.sh` | cópia dos catálogos públicos/técnicos |
| `subir.sh` | sobe a API 3030 e o container `saxweb-demo` (8095); lê antes o `<módulo>/api/demo/ambiente.sh` de cada módulo contratado à parte instalado (simuladores do módulo e as variáveis que a API demo usa) |
| `conciliadora_simulada.js` | simulador da API da Conciliadora (porta 3099), usado pela API demo |
| `sysnf_simulado.js` | simulador do SysNF (porta 3049): autoriza e cancela a NFC-e do SAX PDV no demo |
| `receita_cbs_simulada.js` | simulador da API de créditos da CBS da Receita (porta 3086), usado pela tela Créditos de CBS/IBS |
| `MONITOR_CBS_DEMO=S` (em `subir.sh`) | Monitor da CBS do Acesso restrito sem a Xkey: entra com o apelido e a senha do supervisor do banco demo (`Demonstração` / `Demo@2026`) e mostra a empresa do banco (docs/fiscal/monitor_cbs.md) |
| `demander_simulado.js` | simulador da exportação de dados da Demander (porta 3083, subido por `subir.sh`): devolve o arquivo dos pedidos (registros 16, 17 e 18) e respeita o token; rotas `/_simulador/*` para incluir, alterar e cancelar pedidos. Usado pela tela Integrações > Demander e por `dados/demander.js` |
| `correios_simulado.js` | simulador da API dos Correios (porta 3101, subido por `subir.sh`): acesso, pré-postagem, PDF da etiqueta (demora na primeira busca, como o PPN-288), declaração de conteúdo e preço |
| `sicoob_pagamentos_simulado.js` | simulador das APIs de pagamento do Sicoob (porta 3112, subido por `subir.sh`): PIX, boleto, TED e transferência entre contas; rotas `/_simular/*` para assinar, recusar, liquidar e falhar (inclusive perder a conexão depois de gravar) |
| `sessao.sh`, `sessao.php`, `token.js`, `token_mcp.js` | sessão logada no front, JWT dos colaboradores fictícios e token de conexão do assistente de IA |
| `sem-cron.js` | desliga as rotinas agendadas na API demo |
| `gerar_dados.js`, `dados/*.js` | gerador dos dados fictícios |
| `extrato_exemplo.ofx` | extrato de exemplo para a conciliação (gerado por `gerar_dados.js`) |
