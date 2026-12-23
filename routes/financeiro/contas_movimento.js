var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var contas_movimento = require("../../controllers/financeiro/contas_movimento");

/* GET Contas Movimento */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as contas de movimento cadastradas (tabela ct_mvto — contas bancárias, caixas, etc.).<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND).<br><br>
            <b>Exemplo simples</b> — contas ativas da filial 1: <code>GET /contas_movimento?filial=1&ativa=S</code><br>
            <b>Exemplo combinando filtros</b> — contas bancárias, excluindo transição: <code>GET /contas_movimento?tipo_conta=B&tipo_conta__nin=T</code><br>
            <b>Exemplo de busca textual</b> — por nome ou código exato: <code>GET /contas_movimento?texto=caixa</code><br><br>
            Cada conta retornada inclui um bloco <b>movimentos</b> calculado a partir dos lançamentos de mv_conta: saldo_anterior (saldo conciliado até o dia anterior a data_inicial), entradas e saídas conciliadas no período entre data_inicial e data_final, e saldo (saldo_anterior + entradas − saídas). Ao calcular esses saldos, contas cujo tipo_conta esteja em tipo_conta__nin são excluídas do cálculo.` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem, por exemplo campo igual a nome e ordem igual a asc. Padrão: codigo desc.', example: '[{campo:nome,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre pelo campo nome. Se o texto terminar em aspas, vírgula, ponto, mais, menos ou asterisco, busca por código exato em vez de texto.', example: 'caixa' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial/empresa.', example: 1 } */
        /* #swagger.parameters['ativa'] = { in: 'query', type: 'string', description: 'Filtra pela situação de ativação da conta (S ou N).', example: 'S' } */
        /* #swagger.parameters['tipo_conta'] = { in: 'query', type: 'string', description: 'Filtra pelo(s) tipo(s) de conta: B (Bancária), C (Caixa), F (Financeiro) ou T (Transição). Aceita um valor único ou vários separados por vírgula.', example: 'B,C' } */
        /* #swagger.parameters['tipo_conta__nin'] = { in: 'query', type: 'string', description: 'Exclui da listagem (e do cálculo de saldos) o(s) tipo(s) de conta informado(s). Aceita um valor único ou vários separados por vírgula.', example: 'T' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do período usado para calcular saldo_anterior, entradas e saídas de cada conta no bloco movimentos.', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do período usado para calcular entradas e saídas de cada conta no bloco movimentos.', example: '2026-07-31' } */
    contas_movimento.index(req, res);
});

/* GET Contas Movimento */
/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado da listagem de contas movimento: <code>campos</code> (rótulo, grupo, tipo, operadores e opções das listas) e <code>atalhos</code> (filtros prontos). A listagem aceita <code>avancado</code> (JSON; 422 se inválido), <code>somente_total=1</code> e <code>colunas=a,b,c</code> (catálogo em grid_preferencia/contas_movimento). Em toda leitura de contas (listagem, contagem, exportação, leitura de uma conta, filtros), quem não é supervisor nem acesso restrito vê só as contas liberadas a ele em Colaboradores &gt; Contas do colaborador, como a consulta do desktop, e só as das empresas liberadas (<code>liberadas_colaborador</code> é aceito sem efeito).` */
    contas_movimento.filtros(req, res);
});

/* GET buscas do formulário: conta contábil (analíticas ativas) e histórico contábil (antes de /:id) */
router.get('/busca/:tipo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Busca usada no cadastro de contas movimento: <code>tipo</code> = <b>conta_contabil</b> (plano de contas contábil, só contas analíticas ativas) ou <b>historico_contabil</b> (históricos da contabilidade). Aceita <code>texto</code> (ou "12," para o código exato), <code>offset</code>, <code>limit</code> (até 100) e, na conta contábil, <code>sinteticas=S</code> para incluir as contas sintéticas (usado no resumo do balancete). Responde <code>{ total, data: [{ codigo, nome, cod_contabil?, cod_relacional, ana_sin? }] }</code>.` */
    contas_movimento.buscaContabil(req, res);
});

/* Cadastros repetidos no Open Finance (antes de /:id): só o acesso restrito */
router.get('/open_finance_repetidos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Confere na TecnoSpeed, para cada conta movimento com o Open Finance ligado, os outros cadastros da mesma conta bancária no pagador (até 14/12/2026 cada clique em Open Finance criava um). Não altera nada. Responde <code>{ contas: [{ codigo, nome, descricao, em_uso, repetidos: [{ mascara, extrato_ativo, conexao_ativa, desligar, motivo }] }], total_desligar, falhas, incompleto }</code>; <code>desligar</code> = será desligado pela limpeza (nunca um hash usado por conta movimento nem um cadastro com a conexão do banco ativa). 403: só o acesso restrito. 502: a TecnoSpeed recusou.` */
    contas_movimento.openFinanceRepetidos(req, res);
});

router.post('/open_finance_repetidos/limpar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Desliga na TecnoSpeed o extrato dos cadastros repetidos marcados com <code>desligar</code> na conferência (<code>PUT /account/{hash}</code> com <code>statementActived: false</code>; a TecnoSpeed não exclui cadastro) e registra na auditoria da conta movimento. Responde a conferência com <code>desligado</code> em cada cadastro e o total em <code>desligados</code>. 403: só o acesso restrito. 502: a TecnoSpeed recusou.` */
    contas_movimento.limparOpenFinanceRepetidos(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna uma conta de movimento pelo código, incluindo os dados da <b>filial</b> e do <b>banco</b> vinculados, e um bloco <b>movimentos</b> com o saldo anterior (conciliado até hoje) e as entradas/saídas lançadas no mês corrente, além do saldo atual resultante. Traz também os campos do cadastro do desktop (limite, Pix, cobrança, contabilidade, OFX, TEF, BI, Nextop) com <b>desktop_descricoes</b> dos vínculos, <b>cobranca_homologada</b> (tipo de recebimento homologado que trava os dados da cobrança) e <b>tem_cartoes</b>. 404 para conta de empresa não liberada ou não liberada ao usuário em Contas do colaborador.` */
    contas_movimento.read(req, res);
});

/* Cartões da conta com os dados da Conciliadora */
/* Impressão de cheques da conta (desktop: ConfigCheque.pas) */
router.post('/cheque/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Prévia do texto do cheque com dados de exemplo, sem gravar. Corpo: <code>{ configuracao }</code>. Devolve <code>{ linhas, avisos, erros }</code>.` */
    contas_movimento.chequePrevia(req, res);
});
router.get('/:id/cheque', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Configuração da impressão de cheques da conta: texto com as marcas, linhas por polegada (6 ou 8), condensado, negrito, campos disponíveis e prévia. Conta não liberada: 404.` */
    contas_movimento.cheque(req, res);
});
router.put('/:id/cheque', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Grava a configuração da impressão de cheques: <code>{ configuracao, espacamento: "6"|"8", condensado, negrito }</code>. Texto inválido: 422 com a lista. O SAX desktop usa a mesma configuração. Exige 122.03.` */
    contas_movimento.salvarCheque(req, res);
});
router.get('/:id/cartoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os cartões da conta (ct_cartao) com integrar_conciliadora, produto_conciliadora_id e meio_captura_conciliadora_id.` */
    contas_movimento.cartoes(req, res);
});
router.put('/:id/cartoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Grava os dados da Conciliadora dos cartões da conta (permissão 122.03). Corpo: <code>{ cartoes: [{ codigo, integrar_conciliadora (S/N), produto_conciliadora_id, meio_captura_conciliadora_id }] }</code>. Integrar exige produto e meio de captura; responde 422 com a lista dos problemas.` */
    contas_movimento.salvarCartoes(req, res);
});

/* PUT Contas Movimento */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza uma conta de movimento existente.<br><br>
            Principais campos do body: <b>filial</b>, <b>nome</b>, <b>banco</b>, <b>agencia</b>, <b>conta</b>, <b>titular</b>, <b>tipo_conta</b> (B, C, F ou T), <b>saldo_sistema</b>, <b>saldo_conciliado</b> e <b>ativa</b>.<br>Conciliadora (opcionais, 0 = sem vínculo): <b>fornecedor_conciliadora_id</b>, <b>plano_financeiro_conciliadora_id</b>, <b>centro_custo_conciliadora_id</b>, <b>tipo_pagamento_conciliadora_id</b>, <b>plano_antecipacao_conciliadora_id</b> e <b>centro_antecipacao_conciliadora_id</b>.<br>Campos do desktop (opcionais; só os enviados são gravados): <b>id_interna</b>, <b>limite</b> (só conta bancária), <b>valor_automatico</b>, <b>pix</b> (S exige <b>plano_financeiro_pix_id</b> e <b>centro_custo_pix_id</b>), <b>tipo_carteira</b> (SR/RG), <b>codigo_carteira</b>, <b>codigo_convenio</b>, <b>conta_contabil_id</b>, <b>historico_recebimento_id</b>, <b>historico_pagamento_id</b>, <b>ofx_banco</b>, <b>ofx_agencia</b>, <b>ofx_conta</b>, <b>tef</b>, <b>gerar_bi</b> e <b>nextop_id</b> (0 a 999). Vínculos inexistentes respondem 422; conta usada por tipo de recebimento com cobrança homologada não muda tipo, banco, agência, conta, carteira e convênio; conta bancária com cartões não muda de tipo.` */
    contas_movimento.update(req, res);
});

/* POST Contas Movimento */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria uma nova conta de movimento.<br><br>
            Principais campos do body: <b>filial</b>, <b>nome</b>, <b>banco</b>, <b>agencia</b>, <b>conta</b>, <b>titular</b> e <b>tipo_conta</b> (B = Bancária, C = Caixa, F = Financeiro, T = Transição), mais os campos do desktop e da Conciliadora descritos no PUT (os não enviados ficam com os padrões do desktop). Como o desktop, a conta nova fica liberada em Contas do colaborador aos supervisores e a quem a cadastrou.` */
    contas_movimento.create(req, res);
});

/* DELETE Contas Movimento */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove uma ou mais contas de movimento. Aceita múltiplos códigos separados por vírgula no parâmetro id (ex.: 12,15,20).` */
    contas_movimento.delete(req, res);
});

/* POST Open Finance Contas Movimento */
router.post('/:id/open_finance', verificarjwt, (req, res) => {
        /* #swagger.description = `Habilita a conta movimento (tipo Bancária) no Open Finance da TecnoSpeed. Antes de cadastrar a conta de novo, procura um cadastro da mesma conta bancária no pagador: com a conexão ativa (no hash da conta ou em outro cadastro), conclui o vínculo com ele (grava o hash e o id, marca o Open Finance e gera o protocolo do extrato; resposta com vinculoConcluido e reaproveitado); com o cadastro da conta aguardando o consentimento, devolve o link dele. Sem nada aproveitável, cadastra a conta e devolve o link do conector (openfinanceLink e accountHash). Antes de tudo confere a vaga na licença contratada na Xkey (Usuários do módulo OpenFinance do SAX - OpenFinance, matriz e filiais somadas, contando as contas conectadas e as que aguardam a autorização no banco, do ERP e da API do Xkey Chamados; revogada e desligada não contam): sem vaga ou sem a habilitação, 409 com licenca: true; sem resposta da Xkey, 503. 409: a TecnoSpeed não liberou o link (ex.: conexão ativa em outro cadastro que não foi encontrado); o hash da conta não é trocado. 400: conta já habilitada ou não bancária. 422: banco, agência ou conta faltando. 403: sem a permissão Alterar (122.03).` */
    contas_movimento.openFinance(req, res);
});

router.post('/open_finance/:id', verificarjwt, (req, res) => {
        /* #swagger.description = `Habilita a conta movimento (tipo Bancária) no Open Finance da TecnoSpeed. Antes de cadastrar a conta de novo, procura um cadastro da mesma conta bancária no pagador: com a conexão ativa (no hash da conta ou em outro cadastro), conclui o vínculo com ele (grava o hash e o id, marca o Open Finance e gera o protocolo do extrato; resposta com vinculoConcluido e reaproveitado); com o cadastro da conta aguardando o consentimento, devolve o link dele. Sem nada aproveitável, cadastra a conta e devolve o link do conector (openfinanceLink e accountHash). Antes de tudo confere a vaga na licença contratada na Xkey (Usuários do módulo OpenFinance do SAX - OpenFinance, matriz e filiais somadas, contando as contas conectadas e as que aguardam a autorização no banco, do ERP e da API do Xkey Chamados; revogada e desligada não contam): sem vaga ou sem a habilitação, 409 com licenca: true; sem resposta da Xkey, 503. 409: a TecnoSpeed não liberou o link (ex.: conexão ativa em outro cadastro que não foi encontrado); o hash da conta não é trocado. 400: conta já habilitada ou não bancária. 422: banco, agência ou conta faltando. 403: sem a permissão Alterar (122.03).` */
    contas_movimento.openFinance(req, res);
});

/* POST Refazer a conexão do Open Finance (só o acesso restrito) */
router.post('/:id/open_finance/refazer', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Refaz a conexão do Open Finance de uma conta movimento cujo consentimento no banco falhou, expirou ou foi revogado (situação FALHA, REVOGADO, INATIVO ou parada em PENDENTE_ATIVACAO na TecnoSpeed). Revoga a conexão no mesmo cadastro da TecnoSpeed (<code>PUT /account/{hash}/openfinance/revoke</code> com <code>revokeAndDisable: false</code>, sem criar outro cadastro da conta), desliga o Open Finance da conta (a rotina automática para de tentar o extrato) e devolve o link novo do conector (válido por 72 horas, uso único). Depois da autorização no banco, o vínculo é concluído por <code>POST /contas_movimento/:id/confirmar_open_finance</code>, como na primeira habilitação. Registra na auditoria da conta. Responde <code>{ success, openfinanceLink, accountHash, situacaoAnterior, motivoAnterior, message }</code>. 403: só o acesso restrito. 409: conexão ativa no banco, conta sem cadastro no Open Finance ou a TecnoSpeed não liberou o link (motivo na mensagem). 502: a TecnoSpeed recusou.` */
    contas_movimento.refazerOpenFinance(req, res);
});

/* POST Confirmar Open Finance Contas Movimento */
router.post('/:id/confirmar_open_finance', verificarjwt, (req, res) => {
        /* #swagger.description = `Conclui o vínculo da conta movimento com o Open Finance depois do conector (grava o hash e o id, marca o Open Finance e gera o protocolo do extrato). Confere de novo a vaga na licença contratada na Xkey: sem vaga, 409 com licenca: true; sem resposta da Xkey, 503. 400: vínculo não concluído no conector. 403: sem a permissão Alterar (122.03).` */
    contas_movimento.confirmarOpenFinance(req, res);
});

router.post('/confirmar_open_finance/:id', verificarjwt, (req, res) => {
        /* #swagger.description = `Conclui o vínculo da conta movimento com o Open Finance depois do conector (grava o hash e o id, marca o Open Finance e gera o protocolo do extrato). Confere de novo a vaga na licença contratada na Xkey: sem vaga, 409 com licenca: true; sem resposta da Xkey, 503. 400: vínculo não concluído no conector. 403: sem a permissão Alterar (122.03).` */
    contas_movimento.confirmarOpenFinance(req, res);
});

module.exports = router;