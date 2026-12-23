var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ressarcimento = require("../../controllers/contabil/ressarcimento_st");

/* Contábil e Escrita > SPED > Ressarcimento de ST (as rotas fixas ficam antes de /:id) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Lista as apurações do ressarcimento de ICMS ST (uma por empresa e mês) das empresas liberadas; <code>totais</code> soma o filtro. Situações: DESATUALIZADA (apurar de novo), PENDENTE, PRONTA (pronta para fechar) e FECHADA. Exige 1066.01 (403).<br><br><b>Exemplo</b>: <code>GET /contabil_ressarcimento_st?filial=1&situacao=PENDENTE</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Protocolo, número da nota de saída, código ou descrição do produto.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (só as liberadas ao usuário).' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'DESATUALIZADA, PENDENTE, PRONTA ou FECHADA (várias separadas por vírgula).' } */
    /* #swagger.parameters['mes_inicial'] = { in: 'query', type: 'string', description: 'A partir do mês (AAAA-MM).' } */
    /* #swagger.parameters['mes_final'] = { in: 'query', type: 'string', description: 'Até o mês (AAAA-MM).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_ressarcimento_st/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/contabil_ressarcimento_st).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total.' } */
    ressarcimento.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado do ressarcimento de ST. Exige 1066.01.` */
    ressarcimento.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Empresas liberadas ao usuário, com a UF e se o cálculo atende (PR, RS e SC). Exige 1066.01.` */
    ressarcimento.opcoes(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Apuração com os totais por motivo e situação, a quantidade de compras sem o valor do ST e, no RS, a conferência com a nota de crédito de CFOP 1.603. Exige 1066.01; 404 se não existe ou é de empresa não liberada.` */
    ressarcimento.read(req, res);
});

router.get('/:id/avisos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Pontos a conferir na apuração, com a situação atual das notas: notas fora do espelho fiscal, devoluções de clientes, saídas sem regra na UF e produtos comprados sem ST. Exige 1066.01.` */
    ressarcimento.avisos(req, res);
});

router.get('/:id/itens', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Itens de saída da apuração, cada um com as compras usadas (quantidade, ICMS próprio e ICMS ST). Compra com quantidade 0 é a que está sem o valor do ST. Exige 1066.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número da nota, código ou descrição do produto.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'PENDENTE (todas as pendências), CALCULADO, ENTRADA_SEM_VALOR, SALDO_INSUFICIENTE ou SEM_ICMS_DESTACADO (PR: venda sem direito, não segura o fechamento).' } */
    /* #swagger.parameters['motivo'] = { in: 'query', type: 'string', description: 'SAIDA_OUTRA_UF, EXPORTACAO ou SAIDA_INTERNA_NOVA_ST.' } */
    ressarcimento.itens(req, res);
});

router.get('/:id/compras', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Compras ligadas à apuração, com a origem e o valor do ST; as que faltam informar vêm primeiro. Exige 1066.01.` */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'PENDENTE, INFORMADA, XML, NOTA, GUIA ou VALOR_COMPRA (vazio = todas).' } */
    ressarcimento.compras(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Apura o mês da empresa, ou apura de novo se já existe: RS pelas últimas entradas, SC pela média ponderada e PR pelas contas do ADRC-ST (vendas pela data de emissão, menos as devoluções do mês), a partir do espelho fiscal. Os meses seguintes abertos ficam como DESATUALIZADA. Exige 1066.02; 409 se o mês, ou um mês seguinte, está fechado; 422 se a UF não é atendida.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ano: 2026, mes: 11 } } */
    ressarcimento.apurar(req, res);
});

router.put('/compras/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Informa o ST de uma compra sem valor: base e alíquota da retenção (e o FCP, se houver), do item inteiro. Se o ST está destacado na nota ou veio de guia, só a alíquota interna. No PR, usar_valor_compra = true aplica a alíquota interna sobre o valor da compra (ou sobre base_st, se a base for reduzida). Exige 1066.02; 409 se a compra foi usada em mês fechado.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { base_st: 2000, aliquota_st: 19.5, valor_fcp_st: 0, usar_valor_compra: false } } */
    ressarcimento.informar(req, res);
});

router.put('/compras/:id/guia', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Informa a guia de recolhimento do ST pago pela própria empresa (PR; registro 1115 do ADRC-ST, pedido desde 06/2025). Tipo GNRE ou GR_PR. Não muda o cálculo. Exige 1066.02; 422 se o ST foi recolhido pelo fornecedor ou se falta algum dado; 409 se a compra foi usada em mês fechado.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { tipo: 'GNRE', numero: '0000000000000000', emissao: '2026-11-03', pagamento: '2026-11-03', codigo: '100099', valor: 150.5 } } */
    ressarcimento.guia(req, res);
});

router.get('/:id/conta_grafica', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Linhas da planilha da conta gráfica: itens vendidos no mês com CFOP 6.403 e CST 10, com a nota, o destinatário, o ICMS da operação própria e o ICMS da compra a recuperar. Exige 1066.01.` */
    ressarcimento.contaGrafica(req, res);
});

router.get('/:id/arquivos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Arquivos ADRC-ST gerados para o mês (PR), do mais novo ao mais antigo. <code>desatualizado</code> = o mês foi apurado de novo, ou a guia de uma compra mudou, depois do arquivo; <code>aceita_retorno</code> = dá para informar a resposta da Receita; <code>finalidade_sugerida</code> = SUBSTITUTO se a Receita já recebeu um arquivo do mês. Exige 1066.01; 422 se a empresa não é do PR.` */
    ressarcimento.arquivos(req, res);
});

router.get('/:id/arquivos/conferir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Monta o ADRC-ST do mês e confere com as regras do manual da Receita, sem gravar. <code>erros</code> impedem a geração (linha, registro, regra e mensagem); <code>avisos</code> são pontos a conferir. Exige 1066.02; 409 se o mês está fechado, com pendência ou desatualizado, ou se as notas mudaram.` */
    /* #swagger.parameters['finalidade'] = { in: 'query', type: 'string', description: 'ORIGINAL ou SUBSTITUTO (vazio = a sugerida).' } */
    ressarcimento.conferirArquivo(req, res);
});

router.get('/:id/arquivos/:arquivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Baixa o arquivo ADRC-ST compactado (.zip), pronto para o serviço Arquivo Digital ST do Receita/PR. Exige 1066.01.` */
    ressarcimento.baixarArquivo(req, res);
});

router.put('/:id/arquivos/:arquivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Informa a resposta do portal da Receita para o arquivo mais novo do mês: ENVIADO (com o recibo), VALIDADO (com o protocolo do ADRC-ST), REJEITADO ou GERADO (desfaz a informação). O protocolo libera o fechamento do mês; o do arquivo substituto toma o lugar do anterior. Exige 1066.03; 409 se o mês está fechado ou se há arquivo mais novo.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { situacao: 'VALIDADO', recibo: '', protocolo: '' } } */
    ressarcimento.informarArquivo(req, res);
});

router.post('/:id/arquivos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Gera e guarda o arquivo ADRC-ST do mês (PR, vendas para outros estados, recuperação em conta gráfica). O gerado antes e não enviado passa a SUBSTITUIDO. Exige 1066.02; 422 com <code>erros</code> se o arquivo não passa nas regras do manual; 409 como na conferência.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { finalidade: 'ORIGINAL' } } */
    ressarcimento.gerarArquivo(req, res);
});

router.post('/:id/fechar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Fecha o mês. No PR o protocolo vem do arquivo ADRC-ST aceito pela Receita, com o mesmo valor da apuração; sem ele, só com sem_protocolo = true, e o SPED Fiscal não lança o crédito. Exige 1066.03; 409 se há pendência, se precisa apurar de novo, se um mês anterior está aberto ou se falta o protocolo.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { protocolo: '', sem_protocolo: false } } */
    ressarcimento.fechar(req, res);
});

router.post('/:id/reabrir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Reabre o mês. Exige 1066.03; 409 se um mês seguinte está fechado ou se o SPED Fiscal do mês já foi transmitido.` */
    ressarcimento.reabrir(req, res);
});

module.exports = router;
