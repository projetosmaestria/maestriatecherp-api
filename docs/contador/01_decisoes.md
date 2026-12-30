# Acesso do contador

Sem chamado: Melhoria interna. Plano e seis decisões aprovados em 24/12/2026.

## Decisões aprovadas

| # | Decisão |
|---|---|
| 1 | O contador trabalha no SAX de cada cliente, sem portal separado agora (igual à decisão 6 de `../fiscal/fase3_cbs.md`). |
| 2 | Alteração de regra de imposto vale na hora, com simulação, log e aviso à empresa; aprovação opcional por parâmetro. |
| 3 | Mês fechado bloqueia alterações fiscais, com reabertura por permissão. |
| 4 | Dados financeiros ficam fora do perfil padrão; a empresa libera se quiser. |
| 5 | A transmissão do SPED continua no programa da Receita; o SAX gera o arquivo e guarda o recibo. |
| 6 | Um acesso de contador gratuito por empresa (a regra comercial ainda será definida). |

Etapas: 1 acesso e segurança; 2 área do contador; 3 pacote mensal de XML; 4 regras de imposto com simulação, aviso e
vigência; 5 conferência, SPED e fechamento; 6 guias, pendências e documentos; 7 painel do escritório (depois do piloto).

## Etapa 1: acesso e segurança (aprovada em 24/12/2026, implementada; scripts aplicados só no demo)

### Banco: `${DB_PREFIX}_publico.cad_vend`

| Coluna nova | Tipo | Uso |
|---|---|---|
| `TIPO_ACESSO` | `enum('INTERNO','CONTADOR') NOT NULL DEFAULT 'INTERNO'` | Liga as regras de acesso externo |
| `ACESSO_VALIDO_ATE` | `date NULL` | Último dia de acesso; nulo = sem prazo |

Sem chave estrangeira, índice novo ou permissão nova. O desktop ignora as duas colunas.

### Revisão do banco (24/12/2026, demo e engepad, só leitura)

- `cad_vend`: chave primária `CODIGO`. `GRUPO_USUARIO_ID` com índice: demo 13 colaboradores (9 nulos, 0 órfãos);
  engepad 122, todos nulos.
- `XKEY_USUARIO_ID` (única) existe na engepad e falta no demo: aplicar `script_cad_vend_xkey_usuario.sql` lá antes.
- `grupo_usuario` e `permissoes_grupo_usuario`: chave primária, unicidade (grupo, opção) e FK com `ON DELETE CASCADE`. Sem mudança.
- `usuario_filial`: única (usuário, filial), sem FK. Órfãos: demo 1 filial em 25 linhas; engepad 36 filiais e 3
  usuários em 146. Não afetam esta etapa e não são tratados aqui.
- `permissoes_funcoes`: na engepad faltam 383.03, 1052.07 e os itens 1060, 1063 e 1064 (scripts já existentes). O
  script do grupo inclui só o que existe no catálogo e completa ao rodar de novo.

### Regras da API para `TIPO_ACESSO = 'CONTADOR'`

1. Entra só pela conta Xkey. O login por usuário e senha é recusado e a gravação troca a senha por uma aleatória, para
   não ficar senha em branco (primeiro acesso) nem entrada pelo desktop.
2. Não pode ser supervisor (422 ao gravar).
3. Acesso vencido: login recusado e sessão aberta encerrada na próxima requisição (`verificarjwt`). Aviso no sino do
   supervisor 15 dias antes.
4. Lista de rotas liberadas, no modelo de `utils/token_api_rotas.js`: rota fora da lista responde 403, inclusive as
   consultas que hoje não conferem permissão. As telas que a empresa liberar a mais (ex.: financeiro) entram por permissão.
5. Filiais: as de `usuario_filial`, como hoje.

### Grupos prontos (script reexecutável, no modelo de `script_contador_cbs.sql`)

- **Contador (consulta)**: 021.01, 034.01, 035.01, 036.01, 037.01, 064.01, 067.01, 069.01, 087.01, 096.01, 096.05,
  097.01, 163.01, 164.01, 165.01, 166.01, 167.01, 167.02, 172.01, 313.01, 355.01, 357.01, 368.01, 378.01, 382.01,
  383.01, 391.01, 398.01, 692.01, 712.01, 713.01, 716.01, 1020.01, 1050.01, 1051.01, 1066.01, 1067.01, 1068.01, 1070.01 e as do
  grupo "Contador (CBS)".
- **Contador (fiscal)**: o de consulta mais incluir e alterar (.02 e .03) em 034, 036, 355, 357, 378, 391, 692, 712,
  713, 716 e 1020, e 383.03 (gerar o SPED e marcar como transmitido). Sem excluir regras.

Funções .01 que no SAX também gravam: para o contador, gravar em Competências (163.01) e Histórico contábil (172.01) pede
a 164.02, e gerar ou alterar o SPED (383.01) pede a 383.03 (`utils/contador_rotas.js`). Para os demais usuários nada muda.

### Como usar

Colaboradores > Mais ações > Acesso do contador (só supervisor), depois de vincular o usuário Xkey. Em seguida, aplicar um
dos grupos em Permissões de acesso e conferir a Liberação de filial. O aviso de prazo sai às 7h10 no sino dos supervisores.

### Ao publicar

Aplicar `script_cad_vend_xkey_usuario.sql` e `script_acesso_contador.sql` **antes** da API: sem as colunas ninguém é contador,
mas a coluna e o filtro "Contador" de Colaboradores dão erro se forem escolhidos.

### Limites conhecidos

- Buscas de cliente, fornecedor e produto nos formulários de regras pedem 001.01, 002.01 e 009.01, que não estão nos grupos.
- "Meu perfil" fica bloqueado (as rotas `/colaborador` são negadas ao contador).
- O que a empresa liberar a mais segue as rotas dos tokens de integração (`utils/token_api_rotas.js`) e pode faltar alguma
  tabela auxiliar da tela.

### Verificação em duas etapas

Na conta Xkey (saxwebv2), uma vez para todos os clientes do contador, e não no banco de cada empresa. Depende de
mudança no saxwebv2, entregue à parte.

## Etapa 2: área do contador (24/12/2026, implementada; sem mudança de banco)

Tela inicial do módulo Contábil e Escrita (`accounting/home`), para todos os usuários do módulo, não só o contador:
situação do mês de uma empresa, prazos, documentos emitidos e atalhos (regras de imposto, documentos e livros, apurações e
SPED, contabilidade). API: `GET /contabil_area_contador?filial=&mes=` (`services/contabil/area_contador`), só leitura.

- **Sem permissão própria**, como as outras telas iniciais. Cada bloco segue a permissão da tela de origem: documentos
  368.01, SPED 383.01, competência 163.01, CBS 1064.01 (`GET /painel_cbs`). Sem ela, o item fica visível com o cadeado.
- **Mês padrão**: o anterior. A CBS mostra a situação de hoje, não a do mês.
- **SPED**: vale a geração transmitida, depois a concluída, depois a última. O SPED PIS/COFINS é um por CNPJ raiz e só
  aparece para quem tem todas as empresas da raiz liberadas.
- **Prazos com data**: DAS (dia 20, ou o próximo dia útil), PIS e COFINS (dia 25, ou o dia útil anterior), entrega do SPED
  PIS/COFINS (10º dia útil do segundo mês seguinte, com o Carnaval descontado) e ICMS, ST e DIFAL no dia informado em
  Parâmetros da empresa (`sped_dia_venc_*`). PIS/COFINS deixam de aparecer no fim da vigência do leiaute do SPED PIS/COFINS.
- **Prazo sem data**: o SPED Fiscal, que muda conforme o estado, e o ICMS sem o dia informado. A tela não sugere data.
- "Encerrado" num prazo não quer dizer atraso: o SAX não sabe se a guia foi paga ou se o arquivo saiu por outro programa.

**Correção da etapa 1**: o contador só via as notas em que era o vendedor (033.17) e das transações dele (033.36), então a
Exportação em Lote dele saía vazia. `faturamento_acoes.condicao` agora aplica ao contador só o limite das empresas liberadas.

## Etapa 3: pacote mensal de XML (24/12/2026, implementada; `script_pacote_xml.sql`)

Botão "Pacote do mês" na tela inicial do Contábil e na Exportação em Lote: um .zip por empresa e mês, gerado em segundo
plano e avisado no sino (2 dias para baixar). API: `GET /pacote_xml?filial=` e `POST /pacote_xml/gerar`
(`services/fiscal/pacote_xml`); front: `Batch_export::pacoteAgendar/pacoteProcessar` e `helpers/pacote_xml.js`.

| # | Decisão | Aprovado |
|---|---|---|
| 1 | Notas recebidas | Opção desmarcada, em pasta separada, só com o XML que o SAX já tem |
| 2 | Marcar as notas como exportadas | Não |
| 3 | Nota sem XML | Só listar; a recuperação continua em Faturamentos |
| 4 | Permissão | 368.01, a mesma da Exportação em Lote |
| 5 | Envio automático | Desligado por padrão; por empresa: não enviar, avisar no sino ou enviar por e-mail |
| 6 | Dia e destinatário | Dia 2 (de 1 a 28) e o e-mail do contador no cadastro da empresa, ou os informados |
| 7 | Pacote acima de 15 MB | O e-mail vai sem anexo e avisa para baixar no SAX |
| 8 | Falta de XML no envio automático | Envia assim mesmo e avisa os supervisores no sino |

- **Conteúdo**: documentos de série própria pela data de emissão (autorizados, cancelados e denegados); cancelamentos, cartas de
  correção e inutilizações do mês (no ambiente da empresa); planilha com o resumo, todos os documentos e o que faltou.
- **O que conta como falta**: só o documento que deveria ter XML. Sem autorização, cancelado antes de autorizar e modelos 21/22
  vão para a planilha como aviso. O XML do cancelamento do CT-e não fica no SAX (fica no SysNF): também é aviso.
- **Recebidas**: as lançadas com entrada no mês e as que chegaram da SEFAZ com emissão no mês. Não entram no envio automático.
- **Quem não vê todas as notas** (033.17, 033.36) recebe o pacote só com as suas, com o aviso na planilha e no sino.
- **Envio automático** (`cron.js`, 7h20): mês anterior, do dia escolhido até 5 dias depois, uma tentativa por dia. O registro único
  em `pacote_xml_envio` impede o envio repetido, mesmo com duas instâncias da API. Se a API parar no meio, não dá para saber se o
  e-mail saiu: o mês fica como interrompido, não reenvia e os supervisores são avisados.

## Etapa 4: regras de imposto com simulação, vigência, aviso e aprovação (24/12/2026)

Feito: a parte comum (`services/geral/regra_alteracao`) e as regras de **Cofins, PIS/Pasep e CSLL** (355), **CFOP** (036),
**FCP** (391), **ISS** (1020), **contribuição previdenciária** (378), **ICMS** (034), **IPI e II** (357), **IBS e CBS** (716),
**ICMS do CT-e** (712) e **PIS/COFINS do CT-e** (713), todas com simulação.

### Decisões aprovadas

1. **Simulação** nas 50 notas mais recentes que o usuário pode ver (empresas liberadas), com período e transação opcionais.
2. Obrigatória para o contador; opcional para os demais.
3. **Aviso** no sino dos supervisores, menos quem alterou e quem aprovou.
4. Quando avisar: parâmetro do sistema `regra_imposto_aviso` (só do contador, o padrão; todas; nenhuma). Vale para exclusões.
5. **Vigência** de hoje ou futura (até dois anos), nunca passada; uma alteração pendente por regra, que pode ser cancelada.
6. Regra mudada por outra pessoa ou pelo desktop antes da data: não grava por cima, fica "Não aplicada" e avisa quem
   programou e os supervisores.
7. **Aprovação**: parâmetro do sistema `regra_imposto_aprovacao` (não exigir, o padrão; do contador; de todos os não supervisores).
8. Só supervisor aprova ou recusa, sem permissão nova. A recusa pede o motivo.
9. CT-e: vigência, aviso e aprovação primeiro; a simulação depois, porque o cálculo é outro.
10. Ordem: PIS/COFINS; depois CFOP, FCP, ISS e contribuição previdenciária; IPI, ICMS, IBS/CBS e CT-e depois da trava por empresa.

### Como funciona

- **Simular**: a regra é gravada dentro de uma transação sempre desfeita e as notas são recalculadas com
  `gravarTributos(..., { somenteCalcular: true })`. Só roda com as tabelas da regra em InnoDB. Compara cálculo com cálculo, e
  não com o que está gravado na nota. Limite de 20 segundos em cada passada; a tela diz quantas notas ficaram de fora.
- **Comprovante**: a simulação devolve um texto assinado (usuário, empresa, imposto, regra e conteúdo; 2 horas). Mudar um
  campo invalida, então o contador só grava exatamente o que simulou. A API confere, não só a tela.
- **Vigência**: as tabelas de regra não têm data e o desktop lê as mesmas. A alteração futura fica em
  `principal.regra_imposto_alteracao` e a rotina (`cron.js`, a cada 15 minutos) a grava no dia. A linha fica travada, e duas
  instâncias da API não aplicam duas vezes. O log sai no nome de quem programou.

### Particularidades de cada regra

- **CFOP**: a simulação recalcula só as notas das transações que usam a regra e mostra o CFOP que as regras escolhem
  (5.102 → 5.405), porque na nota emitida prevalece o CFOP gravado. Regra nova não muda nenhuma nota até entrar numa
  transação, e a tela diz isso.
- **FCP**: recalcula notas com produtos. O FCP do destino aparece somado ao DIFAL.
- **ISS**: recalcula notas com serviços. A regra aplicada por filiais só aceita as filiais liberadas ao usuário; isso é
  conferido quando a alteração é pedida, e não de novo no dia em que ela entra.
- **Contribuição previdenciária**: a regra já tem vigência própria, usada no cálculo pela data de emissão. A "Data de
  início" é outra coisa: quando a alteração entra no sistema.

- **ICMS, IPI e II e IBS/CBS**: a regra pode ser de uma empresa; nesse caso a simulação recalcula só as notas dela (se a alteração
  troca a empresa, recalcula as de todas).
- **CT-e** (ICMS, PIS/COFINS e a regra de IBS/CBS com documento CT-e): recalcula os 50 conhecimentos mais recentes, com o
  cálculo do cadastro de CT-e (`cte_cadastro/impostos.js`), em `regra_alteracao/conhecimentos.js`. Entram só os que têm os
  impostos calculados pelas regras (`TRIBUTOS = 'S'`); os digitados não mudam. Se nenhuma regra servir mais, o CT-e aparece
  como "fica sem regra" com o imposto zerado: usar o valor gravado nele diria que nada mudou. O contador precisa simular.

### Regras com empresa (ICMS, IPI e II, IBS/CBS e CT-e)

`regra_alteracao/empresas.js` leva a trava de `regras_filiais.js` ao fluxo:

- Regra de empresa não liberada responde 404 ao simular, gravar e excluir, antes de dizer se há alteração pendente.
- "Alterações programadas" mostra a alteração só se a empresa da regra está liberada antes e depois dela. As transações de
  outras empresas aparecem só como quantidade.
- A alteração programada guarda as empresas de quem a pediu (`filiais`). No dia, a gravação repete a mesma conferência com
  elas, e as transações que a pessoa não via continuam na regra. Perder a liberação depois de programar não cancela a
  alteração: um supervisor pode cancelá-la.

### Limites conhecidos

- Alteração feita no SAX desktop vale na hora, sem simulação, aviso nem aprovação.
- Nota com data anterior, mas lançada ou recalculada depois da virada, usa a regra nova: o cálculo não olha a data da nota.
- Com a API parada na virada, a alteração entra quando ela voltar.
- Excluir regra (só a que nunca foi usada) avisa, mas não passa por aprovação.
- Cofins/PIS, CFOP, FCP e contribuição previdenciária não têm empresa: valem para todas, e a tela diz isso (o ISS pode ser
  aplicado por filiais).

### Ao publicar

Aplicar `script_regra_imposto_alteracao.sql` antes da API. Sem a tabela, gravar na hora continua funcionando.

## Etapa 5: conferência e fechamento do mês fiscal (aprovada em 25/12/2026)

### Decisões aprovadas

1. Tela "Conferência do mês" na área do contador, por empresa e mês, com a quantidade e o link para a tela que corrige.
2. Itens: documentos sem autorização, XML faltando, números pulados sem inutilização, espelho fiscal pendente ou diferente,
   bloqueios dos dois SPEDs, CIAP e bloco K.
3. O arquivo do recibo do SPED (PDF, .rec, texto ou imagem) pode ser anexado, além do número. É opcional.
4. O fechamento do mês fiscal é separado da competência contábil, por empresa e mês.
5. No fechamento, a data que define o mês é a de saída ou entrada.
6. Mês fechado bloqueia: incluir, alterar, cancelar ou excluir nota e CT-e do mês; mexer no espelho, no CIAP, nas apurações
   e nos ajustes; gerar SPED.
7. Continua liberado: consultas, XML, e-mail, retorno da SEFAZ, financeiro e marcar o SPED como transmitido.
8. Pendência grave (documento sem autorização, espelho pendente, bloqueio do SPED) impede fechar. As outras pedem
   confirmação e ficam registradas.
9. Permissão nova com Consultar, Fechar e Reabrir. O contador recebe as duas primeiras. Reabrir fica com a empresa, exige
   motivo e avisa no sino quem fechou.
10. Com o SPED transmitido, pode reabrir, com o aviso de que será preciso retificar.
11. O desktop não é alterado. A conferência compara as notas com a foto do fechamento e lista o que mudou, entrou ou saiu.
12. Só fecha mês terminado, sem exigir os anteriores e sem parâmetro.

### Entregas

1. **Conferência do mês e arquivo do recibo do SPED** (implementada em 25/12/2026; `script_sped_recibo_arquivo.sql`).
2. **Fechamento, reabertura e trava no espelho, no CIAP, nas apurações e nos SPEDs** (implementada em 25/12/2026;
   `script_fechamento_fiscal.sql`, permissão 1074).
3. **Trava nas notas e no CT-e** (implementada em 25/12/2026; sem script nem permissão nova).

### Conferência do mês (entrega 1)

- `GET /contabil_conferencia_mes/:bloco?filial=&mes=AAAA-MM`, só leitura. A tela pede cada bloco em separado, porque os dos
  SPEDs montam o arquivo inteiro. Regras puras em `services/contabil/conferencia_mes/regras.js`.
- Nenhuma regra é repetida: os blocos chamam o pacote de XML, a inutilização da série, a auditoria do espelho, o CIAP, o
  bloco K e a validação de cada SPED. SPED já transmitido não é validado de novo.
- Sem permissão própria. Cada item segue a permissão da tela de origem e aparece com cadeado sem ela. Empresa não liberada
  responde 404.
- "Resolver" (GRAVE) é o que vai impedir o fechamento na entrega 2; "Conferir" (AVISO) não impede.

### Limites conhecidos da entrega 1

- Documentos e numeração usam a data de emissão; espelho e SPEDs, a de saída ou entrada. A tela avisa.
- NFS-e de série que não autoriza pelo SAX só gera aviso: não há como saber se saiu no portal da prefeitura.
- Notas de papel (modelo 01) ficam fora.
- O SPED PIS/COFINS é por CNPJ raiz: só é conferido para quem tem todas as empresas do CNPJ liberadas.
- O arquivo do recibo vai até 5 MB, ou menos se o `max_allowed_packet` do banco for menor. O conteúdo não é conferido com
  o arquivo transmitido.

### Ao publicar a entrega 1

Aplicar `script_sped_recibo_arquivo.sql` antes da API. Sem a tabela, só anexar o recibo é recusado, com aviso.

### Fechamento do mês (entrega 2)

- `GET /contabil_fechamento_fiscal`, `GET /contabil_fechamento_fiscal/alteracoes`, `POST /contabil_fechamento_fiscal/fechar` e
  `/reabrir`. Fica na tela Conferência do mês. Permissão 1074: 01 Consultar, 02 Fechar, 03 Reabrir.
- Ao fechar, a API refaz a conferência. Item GRAVE responde 422; item AVISO responde 409 até vir confirmado com a mesma
  quantidade, e fica gravado no evento.
- A trava é uma só: `exigirAberto()` de `services/contabil/fechamento_fiscal/trava.js`, chamada dentro da transação de cada
  gravação do espelho, do CIAP, do ICMS RS, do bloco K, do ressarcimento de ST e dos dois SPEDs. Rotina nova que grave dado
  fiscal de um mês precisa chamá-la.
- CIAP: a operação é desfeita quando muda parcela ou baixa de um mês fechado.
- `fiscal_fechamento_documento` guarda os totais e um resumo dos itens de cada nota e CT-e. `alteracoes` compara com o que está
  no banco e devolve o que mudou, entrou ou saiu.
- A reabertura exige motivo, avisa no sino quem fechou e, com SPED transmitido, avisa que será preciso retificar.

### Limites conhecidos da entrega 2

- O desktop não é travado: o que ele mudar numa nota ou num CT-e do mês fechado aparece na lista do que mudou.
- O SPED PIS/COFINS é por CNPJ raiz: uma empresa com o mês fechado trava os lançamentos e a geração de todas as do CNPJ.
- Quem não tem todas as empresas do CNPJ liberadas não confere o SPED PIS/COFINS.
- Estoque de abertura da CBS e inventário ficam fora da trava. O arquivo da ADRC-ST e o protocolo continuam liberados.

### Ao publicar a entrega 2

Aplicar `script_fechamento_fiscal.sql` antes da API. Sem as tabelas, nenhum mês fica fechado e o resto funciona como antes.
Quem já é contador só recebe Consultar e Fechar quando o grupo é aplicado de novo em Colaboradores > Permissões de acesso.

### Trava nas notas e no CT-e (entrega 3)

- `services/contabil/fechamento_fiscal/trava_documentos.js`, sobre a mesma `exigirAberto()`: `exigirNotas()` e `exigirCtes()`
  para o que já está gravado, `exigirNovos()` para o que vai entrar ou mudar de data, `motivosNotas()` e `motivosCtes()` para
  prévias. Rotina nova que inclua, altere, cancele ou exclua nota ou CT-e precisa chamá-la, dentro da transação.
- Conta o mesmo que a foto: série que gera livro fiscal, pela data de saída ou entrada. Nota com erro de gravação fica fora,
  porque precisa ser excluída e refeita.
- Incluir: nota de entrada (também pelo XML e a NFS-e recebida), nota de saída, SAX PDV, CONEMB, CT-e recebido, CT-e emitido e
  ordem de faturamento da imobiliária.
- Alterar: CFOP, custo, chave, datas, observações, volumes, pesos, endereço e impostos pelo XML, além do CT-e. Trocar a data
  confere o mês de origem e o de destino. No XML em lote, só as notas do mês fechado ficam de fora, com o motivo.
- Cancelar: a conferência vem antes de chamar a SEFAZ ou a prefeitura. Vale também para o cupom do SAX PDV.
- Excluir: Gerenciador de faturamentos, estorno de ordens (de faturamento, de repasse e do shopping) e CT-e.
- Continuam liberados: autorização e consulta na SEFAZ, conclusão no SAX do que o órgão já cancelou, carta de correção, plano
  financeiro, centro de custo, projeto, vendedor e comissão, rastreamento, separação e expedição.

### Limites conhecidos da entrega 3

- O faturamento de pedidos e as notas do repasse saem sempre com a data de hoje, e o mês atual não pode ser fechado. Por isso
  não passam pela trava.
- Venda do SAX PDV feita sem conexão e enviada depois do fechamento é recusada até o mês ser reaberto.

## Etapa 6: guias, pendências e documentos (aprovada em 25/12/2026)

| # | Decisão |
|---|---|
| 1 | Duas telas no Contábil e Escrita: **Guias e impostos** (1076) e **Pendências e documentos** (1077). |
| 2 | A guia é enviada pelo contador ou pela empresa: PDF, tipo, mês, vencimento e valor. Código de barras opcional; informado, o SAX confere o valor. |
| 3 | A conta a pagar não nasce sozinha: a empresa confere e clica em Gerar conta a pagar. |
| 4 | Fornecedor, plano e centro de custo: padrão por empresa e tipo de guia, nos Parâmetros da empresa. Pode mudar ao gerar. |
| 5 | Pagamento fora da remessa bancária, como no DARF da CBS. A guia passa a Paga com a baixa do título. |
| 6 | O contador vê se a guia foi recebida, gerada ou paga, sem acesso ao Financeiro. |
| 7 | Guia repetida (tipo, mês e empresa) gera aviso. Corrigir é enviar uma substituta; se o título já foi pago, a troca é recusada. |
| 8 | Sino ao chegar e 3 dias antes do vencimento, se não paga. E-mail opcional por empresa. |
| 9 | Pendências: título, prazo, conversa e anexos dos dois lados; aberta, respondida e concluída. Só quem pediu conclui. |
| 10 | Documentos por empresa, categoria e mês, com validade opcional e aviso 30 dias antes. |
| 11 | Documentos de folha em categoria restrita, com permissão própria (dados pessoais). |
| 12 | Arquivos no banco, até 10 MB cada: PDF, imagem, Word, Excel, TXT, XML e ZIP (ZIP só para baixar). |
| 13 | Guia com título e pendência respondida são canceladas, não excluídas. Tudo no histórico. |

Entregas: 1) Guias e impostos (implementada); 2) Pendências (implementada); 3) Documentos (implementada). `contador_arquivo`
recebeu na entrega 2 a coluna das mensagens e na 3 a dos documentos.

### Entrega 1: Guias e impostos (`script_contador_guias.sql`)

- API em `services/contabil/contador_guia/` (`/contador_guia`); tela `accounting/tax_guides`.
- O banco guarda só ATIVA, SUBSTITUIDA e CANCELADA. Recebida, Conta gerada e Paga saem do título. Assim, baixa, estorno e
  exclusão do título, também pelo desktop, já valem para a guia.
- Não há edição: corrigir é enviar a guia que substitui a anterior. A conta em aberto da anterior é excluída, com log e aviso.
  Conta paga, em remessa ou com lançamento: 409, e nada muda.
- Cancelar guia com conta pede também a 1076.04, porque exclui a conta. Só se exclui a guia recebida que nunca teve conta nem
  corrigiu outra.
- O contador não alcança `/contador_guia/:id/conta_pagar`, mesmo com a permissão, e não recebe o código do título.
- Código de tributo (começa com 8) vai para `pagamento_titulo`, e a remessa o recusa com a explicação. O de boleto comum fica
  só no histórico do título, para não entrar na remessa.
- Os prazos da tela inicial mostram a guia do imposto do mês, para quem tem a 1076.01.
- Avisos para quem tem a 1076.04 e a empresa liberada; sem ninguém, para os supervisores. Vencimento: todo dia às 7h20.

### Limites conhecidos da entrega 1

- A guia não é ligada a um título que já existe, nem marcada como paga sem título.
- Baixa parcial do título já mostra a guia como Paga.
- O teto de gastos não é conferido ao gerar a conta (igual ao DARF da CBS). A alçada vale.

### Ao publicar a entrega 1

Aplicar `script_contador_guias.sql` antes da API. Quem já é contador só recebe Consultar e Enviar quando o grupo é aplicado de
novo em Colaboradores > Permissões de acesso. Ninguém recebe Gerar conta a pagar até ser liberado.

### Entrega 2: Pendências (`script_contador_pendencias.sql`)

- API em `services/contabil/contador_pendencia/` (`/contador_pendencia`); tela `accounting/accountant_requests`.
- O lado (EMPRESA ou CONTADOR) sai do login, nunca da tela. "Só quem pediu conclui" vale para o lado: qualquer pessoa da
  empresa conclui o que a empresa pediu, e o contador o que o contador pediu. O mesmo vale para alterar o título e o prazo,
  reabrir, cancelar e excluir.
- ABERTA espera o outro lado, RESPONDIDA espera quem pediu. Mensagem de quem pediu devolve para ABERTA. A tela mostra isso em
  Aguardando e no filtro Esperando você.
- Mensagem não é alterada nem excluída. Só se exclui a pendência aberta que o outro lado não respondeu; exclusão em lote é
  tudo ou nada.
- Até 5 arquivos de 10 MB por mensagem, 20 MB no total. O tipo é conferido pelo conteúdo, não só pelo nome. PDF e imagem abrem
  no navegador; os demais são só baixados.
- Aviso no sino para quem já escreveu na conversa pelo outro lado. Na primeira vez, para todos os que têm a 1077.02 e a empresa
  liberada (na empresa, sem ninguém, os supervisores). Se nenhum contador puder ser avisado, a tela diz.
- Prazo: um aviso por pessoa, às 7h25 da véspera (ou do próprio dia, se a pendência foi aberta depois), para quem ainda
  precisa responder.

### Limites conhecidos da entrega 2

- O aviso é só no sino, sem e-mail.
- Pendência vencida só fica destacada na lista; não há novo aviso depois do prazo.
- Os contadores da mesma empresa veem as pendências uns dos outros.

### Ao publicar a entrega 2

Aplicar `script_contador_guias.sql` e `script_contador_pendencias.sql` antes da API. Quem já é contador só recebe a 1077 quando
o grupo é aplicado de novo em Colaboradores > Permissões de acesso. Na empresa, liberar a 1077 a quem vai responder.

### Entrega 3: Documentos (`script_contador_documentos.sql`)

- API em `services/contabil/contador_documento/` (`/contador_documento`); tela `accounting/accountant_documents`.
- Categorias fixas: contrato social, certidão, alvará ou licença, procuração, contrato, extrato bancário, balanço ou relatório,
  folha de pagamento e outro. O mês é opcional, menos na folha.
- Os dois lados consultam e baixam. Só o lado que enviou altera (1077.04) ou exclui (1077.05). A empresa do documento não muda.
- Ao alterar, os arquivos novos substituem os anteriores. Para guardar a versão antiga, enviar outro documento.
- Folha (1077.06): sem a permissão, o documento não entra em lista, contagem nem exportação, e abrir responde 403. O log não leva
  título, observação nem nome de arquivo, porque quem vê o log pode não ter a permissão. Nenhum grupo pronto recebe a 06.
- Vigente, A vencer (até 30 dias) e Vencido são calculados, não gravados.
- Aviso no sino ao chegar, para o outro lado, e 30 dias antes da validade, para os dois. Recebe quem tem a 1077.04 e a empresa
  liberada (na empresa, sem ninguém, os supervisores). Roda às 7h30: um aviso por pessoa e validade. Mudou a validade, avisa de novo.

### Limites conhecidos da entrega 3

- O aviso é só no sino, sem e-mail, e não se repete depois do vencimento.
- O documento renovado em outro registro não encerra o antigo, que continua como vencido até ser excluído.
- Todos os contadores com a 1077.06 e a empresa liberada veem a folha da empresa inteira.

### Ao publicar a entrega 3

Aplicar `script_contador_documentos.sql` antes da API. Quem já é contador só recebe a 1077.04 quando o grupo é aplicado de novo.
Liberar a 1077.06 pessoa a pessoa, só a quem cuida da folha.

## Etapa 7: Painel do escritório (aprovada em 26/12/2026; sem mudança de banco)

O contador vê numa lista só a situação do mês de todos os clientes, sem entrar em cada um.

### Decisões aprovadas

1. Fica em Contábil e Escrita > SPED e arquivos > Contador > Painel do escritório, com atalho na escolha da empresa do login.
2. Só para quem entrou pela conta Xkey, e só com as empresas em que é contador.
3. Uma linha por empresa (filial) liberada, com busca e escolha do mês. Abre no mês anterior.
4. Mostra notas sem autorização, os dois SPEDs e o fechamento; o próximo prazo e as guias não enviadas ou não pagas; as
   pendências esperando o contador e os documentos a vencer ou vencidos.
5. Primeiro quem precisa de atenção. Filtros rápidos: Esperando você, Prazo próximo e SPED a gerar.
6. Valem as permissões do contador em cada cliente; sem permissão, cadeado. Nenhum valor em dinheiro.
7. A API confere vínculo, bloqueio e prazo do acesso a cada leitura. A senha não vai ao navegador. A chave vale 12 horas.
8. Leitura na hora, 4 empresas por vez, até 10 s cada, guardada 10 min, com botão Atualizar. Um cliente fora do ar não trava os
   outros.
9. Cliente com servidor próprio: consulta a API dele. Se for antiga, "Entre na empresa para ver".
10. O clique troca de empresa e já abre a tela do item.
11. Só consulta, sem ações em lote.
12. Exceção ao padrão de listagem: exporta XLSX, CSV e PDF e guarda as colunas no navegador; sem filtro avançado.
13. Resumo por e-mail fica para depois.

Entregas: **1** API; **2** tela, com a abertura direta no item, exportação, novidade e post da wiki.

### Entrega 1: API (`/contador_painel`)

- `POST /contador_painel/entrar` troca o e-mail e a senha da conta Xkey pela chave; `GET /contador_painel` (header
  `x-chave-painel`) devolve as linhas. Serviço em `services/contabil/painel_escritorio/`.
- O resultado fica na sessão da chave, nunca é dividido entre usuários. O acesso é conferido no banco do cliente no máximo 1 min
  antes de cada resposta: acesso bloqueado ou vencido vira um aviso na linha; vínculo retirado some.
- Cada linha reaproveita a tela inicial do contador (`services/contabil/area_contador`), com o mesmo resultado.
- Precisa de atenção: pendência esperando o contador, prazo em até 5 dias, guia vencida sem pagamento, nota sem autorização, SPED
  com erro ou documento vencido. SPED apenas não gerado não conta, mas entra no filtro SPED a gerar.
- Vários CNPJs no mesmo banco são um cliente só, como no login.
- Servidor próprio: na entrada, a API central pede uma chave à API do cliente. Do que ela devolve só passam os campos conhecidos e
  os CNPJs que a Xkey informou para ela.
- As consultas à Xkey usam a mesma fila do Monitor da CBS (`services/geral/fila_xkey.js`).

### Limites conhecidos da entrega 1

- A chave fica na memória: se a API reiniciar, o painel responde 401 e o SAX Web entra de novo. Com mais de um processo da API
  atrás do mesmo endereço, a chave só vale no processo em que nasceu (igual ao Monitor da CBS).
- Mudança de permissão no cliente aparece em até 10 min, ou no Atualizar.
- Empresa retirada do usuário na Xkey sai da lista na próxima entrada (até 12 horas). O vínculo no banco do cliente vale na hora.
- Servidor próprio que não respondeu na entrada só é tentado de novo com outra entrada (`refazer_entrada`).

### Entrega 2: tela (SAX Web `accounting/office_panel`)

- Aparece no menu só para quem entrou pela conta Xkey, pode trocar de empresa e é contador em alguma delas. Aberta pelo endereço por
  outro usuário, mostra um aviso.
- `POST /auth/xkey` passa a dizer em quais empresas o acesso é de contador (`contador` em cada item de `empresas` e no login direto;
  não vai no token). É o que liga o menu e o atalho na escolha da empresa. API de cliente anterior não informa e conta como não.
- `App\Libraries\PainelEscritorio` guarda a chave na sessão do servidor, ligada à conta, e a mantém na troca de empresa. Sair e a
  inatividade apagam. As células saem prontas de lá, iguais na tela e na exportação.
- A tela consulta de novo até todas as empresas responderem. Busca e filtros rápidos são feitos no navegador.
- O clique usa a troca de empresa do cabeçalho com um destino da lista `PainelEscritorio::DESTINOS`, com o mês e a empresa no filtro.
- Colunas guardadas no navegador (`colunasLocais` de `helpers/colunas_grid.js`).
- Corrigido junto: `GET /auth`, que o login consulta para ler as permissões, faltava nas rotas do contador
  (`utils/contador_rotas.js`). Sem ela, o contador não concluía o login pela conta Xkey.

### Limites conhecidos da entrega 2

- Quem atende um cliente só não tem o painel: a tela inicial do Contábil já mostra o mês dele.
- Quem já estava logado antes da atualização precisa sair e entrar de novo para o painel aparecer.
- Testado com a Xkey simulada, inclusive servidor próprio e API antiga. Falta testar com uma conta Xkey real.
