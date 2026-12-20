# Integração Demander — decisões (19/12/2026)

Levantamento: `levantamento.md`. Alteração sem chamado: "Melhoria interna: integração Demander no SAX Web (como no
desktop)". As 12 decisões abaixo foram aprovadas como recomendadas.

## Etapas
1. **Parâmetros**: revisão do banco (`scripts_banco/script_integracao_demander.sql`), tela Integrações > Demander com
   tudo da tela do desktop (dados, pedidos, tipos de pedido × status, faturamento por empresa, avisos e "Quem processa").
2. **Importação pela API**: leitor do arquivo, rotina agendada, tela "Pedidos da Demander" no padrão completo,
   "Sincronizar agora" (433.94) e ajuste no desktop para pular as empresas processadas pela web.
3. Faturamento automático e transmissão pelo serviço `services/vendas/faturar_pedido` (decisões abaixo, em
   "Etapa 3").
4. "Pronta entrega" na API nova (decisões abaixo, em "Etapa 4"; vale quando a Demander trocar o servidor — até lá a
   ServiceAPI do desktop atende).

## Decisões
1. Entrega nas 4 etapas acima; até a etapa 2 "Quem processa" fica no desktop.
2. **Quem processa**: `PROCESSADO_POR = 'WEB'` faz a API importar e desliga `INTEGRACAO_AUTOMATICA` (o desktop deixa de
   ler). Pedidos já importados pelo desktop são reconhecidos (`cad_orca.DEMANDER = 'S'`, mesma empresa, `COD_EXTERNO` =
   número) e não entram de novo.
3. **Token** cifrado em `CREDENCIAIS_WEB` (AES-256-GCM, chave `DEMANDER_CHAVE_CRIPTOGRAFIA` ou a das integrações de
   marketplace, contexto `DEMANDER:<empresa>`). Enquanto o desktop processa, o token digitado também vai para a coluna
   `TOKEN`, que o desktop lê em texto. O token nunca volta para a tela.
4. Chamadas reais à Demander só com `DEMANDER_LIBERADO=S` e a rotina só com `DEMANDER_AGENDADO=S` (nunca com
   `SAX_SEM_CRON`); demo e testes usam o simulador `demo/demander_simulado.js`.
5. Rotina a cada 5 minutos (2 chamadas por leitura = o limite da Demander). 429 adia para a rodada seguinte, sem
   esperar parado; a data da última leitura avança mesmo com pedido com erro (ele fica na tabela de controle com novas
   tentativas em 5, 15, 60 e 240 minutos, até 5, relido das linhas guardadas).
6. Cadastro que não existe no SAX (cliente, vendedor, produto, condição e forma de pagamento, tabela de preço,
   transportadora): o pedido fica "com pendência" até o ajuste, com "Reprocessar" na tela.
7. **Correção**: pedido × orçamento pelo **status** do pedido na Demander (o desktop comparava o tipo de pedido).
8. **Cliente novo** sem o sexo "M" fixo e sem telefone de preenchimento; cliente existente só recebe o código da Demander.
9. Impostos pela gravação única do pedido; parcelas pela forma de pagamento a partir da **data do pedido** (o desktop
   usava a data da importação).
10. Permissões: 1014 (Parâmetros das integrações: .01 consultar, .03 alterar, .06 testar) ou 315 na transição;
    433.94 Sincronizar Pedidos Demander (sincronizar, reprocessar e descartar). Nenhum código novo.
11. Fora: `produto_demander_filial`, `produto_demander_ids` e as pendências da Demander (o desktop não usa).
12. Post na wiki "SAX Web: Integração Demander" e novidade a cada etapa entregue.

## Regras técnicas (etapas 1 e 2)
- Parâmetros: catálogo em `services/integracao/demander/configuracao.js` (campo da tela → coluna do desktop).
  Tipos de pedido × status e faturamento por empresa são trocados inteiros ao salvar.
- Leitura (`services/integracao/demander/cliente_http.js`): os dois GETs do desktop; período = última leitura − 10
  minutos (sem leitura anterior: 3 dias). Depois de ler, a data avança para a do cabeçalho do arquivo (ou a hora do
  início da leitura). Um pedido sem mudança (mesmas linhas: `ASSINATURA`) não é processado de novo.
- Controle: `principal.pedido_demander` (empresa + número), situação `AGUARDANDO`, `IMPORTADO`, `COM_ERRO`,
  `DESCARTADO`, `CANCELADO`; as linhas do arquivo ficam guardadas para o "Reprocessar".
- Pedido novo: status de orçamento → EA; status de pedido → AI (só com "Importar pedidos"); cancelado não entra.
  Já importado: faturado não muda; orçamento em aberto com status de pedido e "Atualizar orçamentos para pedidos" é
  aprovado (AI + status de conversão da empresa) se não foi alterado no SAX; cancelado com "Atualizar para cancelado"
  é cancelado se não foi faturado nem separado (senão, pendência).
- Status do pedido no SAX: o do tipo de pedido (`demander_tipo_pedido`), senão o status padrão dos parâmetros.
- Log: parâmetros em `log_alteracao` com a tabela `integracao_demander` (registro = empresa); ações nos pedidos com a
  tabela `pedido_demander`; o pedido gravado no log do próprio pedido de venda.

## Etapa 3 — faturamento automático (19/12/2026, decisões aprovadas como recomendadas)
1. Só faturam os pedidos que a **web** importou ou aprovou e que ficaram como pedido aprovado (AI). Os importados pelo
   desktop não são faturados pela API.
2. Vale a linha de "Faturamento por empresa" **da empresa do pedido**; sem linha para a empresa, não fatura (o desktop
   usava a primeira linha da lista).
3. Faturamento pelo serviço único `services/vendas/faturar_pedido`: saldo total, tudo ou nada, com a conferência de
   crédito. Cliente bloqueado não é faturado e fica com aviso; a rotina nunca libera crédito.
4. "Faturar e transmitir" transmite a NF-e/NFC-e como o Gerenciador de faturamentos: SysNF quando a empresa usa,
   senão o serviço do desktop. Nota que ficou pendente na SEFAZ (P) nunca é reenviada.
5. A tela oferece só "Faturar" e "Faturar e transmitir". Linha antiga com "Faturar e receber" vale como "Faturar".
6. Erro não desfaz a importação: o pedido fica importado, o resultado vai para as colunas novas de `pedido_demander`
   (`FATURAMENTO`, `NOTA_ID`, `FATURAMENTO_MENSAGEM`, `DATA_FATURAMENTO`) e para `aviso_pedido_fulfillment` /
   `aviso_nota_fiscal_fulfillment` com `API = 'DEMANDER'` (usuário: quem pediu ou o vendedor do pedido). Sem nova
   tentativa automática: a tela tem "Faturar agora" e "Transmitir agora".
7. Com "Avisar o faturamento de pedidos fulfillment", erro no faturamento ou na transmissão avisa no sino quem tem
   433.94.
8. Tela "Pedidos da Demander": situação do faturamento (com a nota) na grid, no filtro, nas colunas, no filtro
   avançado, na prévia e na exportação; Mais ações "Abrir a nota", "Faturar agora" (019.16) e "Transmitir agora"
   (033.20). Nenhum código de permissão novo.
9. Banco: `scripts_banco/script_integracao_demander_faturamento.sql` só acrescenta colunas e índices em
   `pedido_demander`. Sem impacto no desktop.
10. Desktop: nada muda.
11. Mesmo ramo `tarefa/integracao-demander` (api e saxweb3.0).
12. Post da wiki revisado, novidade, documentação da API, testes e artefato.

### Regras técnicas (etapa 3)
- `services/integracao/demander/faturamento.js`: `faturar` (automático depois da importação, ou manual), `transmitir`
  (manual) e `transmitirNota`. Trava em memória por registro; o pedido precisa estar em AI ou AP, sem nota.
- Situações: `FATURADO`, `TRANSMITIDO`, `TRANSMISSAO_PENDENTE`, `ERRO_FATURAMENTO`, `ERRO_TRANSMISSAO`; sem valor =
  não faturado pela integração (`NAO_FATURADO` nos filtros).
- Pedido importado com pendência não é faturado automaticamente (mensagem pede para conferir e usar "Faturar agora").
- A rotina agendada fatura com contexto de acesso restrito (as transações não são limitadas pelo vendedor); "Faturar
  agora" usa o usuário logado e confere 019.16 (e 033.20 para transmitir) na API.
- Rotas: `POST /integracao/demander/pedidos/:id/faturar` e `/transmitir` (422 com `resultado` `erro_*` quando o
  faturamento ou a transmissão falham).

## Etapa 4 — pronta entrega (19/12/2026, decisões aprovadas como recomendadas)
1. **Endereço**: `POST /integracao/demander/pronta-entrega` (com `/cnpj/<cnpj>` na instalação de várias empresas) e a
   cópia no caminho da ServiceAPI do desktop, `/sax/demander/ws-pronta-entrega`, para a Demander só trocar o servidor.
   Corpo e resposta iguais aos do desktop; o corpo também é aceito em texto (o desktop lia o corpo cru).
2. **Autenticação**: Basic auth do usuário e da senha de Parâmetros > Parâmetros da API, só com o parâmetro **ativo**
   (o desktop aceitava o inativo); usuário e senha conferidos exatamente (maiúsculas e minúsculas contam) e a senha
   comparada sem diferença de tempo;
   validade e IPs permitidos do parâmetro valem quando a base os tem. 30 envios por minuto por parâmetro; 10 tentativas
   erradas por minuto bloqueiam o IP por 1 minuto (429 com Retry-After). 401 com `WWW-Authenticate`. A senha nunca
   vai para o log.
3. **Empresa**: a única com a integração ativa entre as liberadas no parâmetro (todas ou `parametro_api_sax_empresas`);
   nenhuma ou mais de uma → 422 pedindo para restringir o parâmetro (o desktop processava o arquivo em todas).
4. **"Quem processa"**: vale com SAX desktop ou SAX Web, como no desktop; as regras de importação são as da leitura.
5. **Pedido repetido**: o já importado não entra de novo (responde a situação atual); dois envios do mesmo pedido ao
   mesmo tempo esperam um pelo outro (fila em memória por empresa + número).
6. **Faturamento**: na hora, pelas regras da etapa 3; com "Faturar e transmitir", a resposta sai depois da transmissão.
   O reenvio de pedido que ficou com erro no faturamento fatura de novo (o desktop só procurava a nota).
7. **Resposta**: `retorno` com os textos do desktop ("NFOK" ou "PEDIDO n IMPORTADO E NÃO FATURADO"), `codclientezada` e
   `mensagem` com o motivo quando não há nota ou XML. 200 importado (faturado ou não); 401 login; 403 IP; 422 arquivo
   inválido, empresa não definida ou pedido que não entrou (`retorno` "pedido n não encontrado/integrado" e a pendência
   em `mensagem`); 429 limite; 500 só o inesperado (o desktop respondia 500 para tudo).
8. **XML**: o XML autorizado da nota (`xml_fatur.XML_NFE`); nota pendente ou não transmitida volta sem `xmlnfe`. Pedido
   faturado fora da integração: vale a última nota não cancelada do pedido (como o desktop).
9. **Telas**: Pedidos da Demander com o filtro "Origem" (segmentado), o selo "pronta entrega", a origem na prévia, na
   exportação (coluna Origem e filtro) e no filtro pronto "Enviados pela Demander (pronta entrega)"; tela da integração
   com o cartão "Pronta entrega" (endereço para a Demander, parâmetros da API que podem enviar e último recebimento).
10. **Responsável**: o pedido fica com a origem `PRONTA_ENTREGA` e o colaborador do parâmetro da API como usuário
    (sem colaborador, o vendedor do pedido — ver as correções abaixo). Cada recebimento vai para o log das chamadas
    (`log_demander`, origem `pronta_entrega`, sem a senha e sem o conteúdo).
11. **Banco e desktop**: nenhum script (a coluna `ORIGEM` é da etapa 1); o desktop não muda.
12. Mesmos ramos; documentação da API (inclusive `/doc/integracao`, com o esquema Basic), testes, simulador do demo
    (`POST /_simulador/pronta-entrega`), post da wiki, novidade e artefato.

### Correções achadas no teste da etapa 4 (valem para a rotina das etapas 2 e 3)
- `cad_orca.LIG_ID_USUARIO` tem a FK `FK_MOVIMENTACAO_USUARIO` para `cad_vend` e o gatilho `TRI_GERENCIA_STATUS_INSERT`
  copia o usuário para `cad_orca_status` (que não aceita nulo): o pedido gravado sem usuário (rotina agendada, pronta
  entrega de parâmetro sem colaborador) falhava. Agora leva o **vendedor do pedido**.
- `cad_nf.usuario_faturamento_id` é obrigatório: o faturamento automático sem usuário também leva o vendedor do pedido.

## Diferenças conscientes em relação ao desktop
- Orçamento que virou pedido: a web **aprova** o orçamento existente (o desktop regravava o pedido inteiro com os itens
  da Demander).
- Pedido novo com status de pedido só entra com "Importar pedidos" marcado.
- Sem setor de estoque nos parâmetros: o pedido fica com pendência (o desktop gravava setor 0).
- Pedido de transportadora com código inexistente: a mensagem cita a Demander (o desktop dizia "MERCOS").
- Faturamento pela linha da empresa do pedido (o desktop usava a primeira linha) e o aviso no sino com
  "Avisar o faturamento de pedidos fulfillment" (o desktop não lia essa opção para a Demander).
- Pronta entrega: só parâmetro da API ativo, empresa única entre as liberadas, status HTTP por tipo de erro, novo
  faturamento no reenvio do pedido com erro e XML só da nota autorizada.
