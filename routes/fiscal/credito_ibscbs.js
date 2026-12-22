const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const creditos = require('../../controllers/fiscal/credito_ibscbs');

/* Contábil e Escrita > Relatórios gerenciais > Créditos de CBS/IBS. Permissão 1052. */

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos do tributo (tributo=CBS|IBS).' */
	creditos.filtros(req, res);
});
router.get('/estado', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Empresas liberadas e, por raiz de CNPJ, a última busca na Receita, a busca em andamento, as buscas usadas hoje e a última importação do IBS. Exige 1052.01.' */
	creditos.estado(req, res);
});
router.get('/buscas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Histórico das buscas na Receita e dos arquivos importados (limit até 200). Exige 1052.01.' */
	creditos.buscas(req, res);
});
router.post('/sincronizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Lê o XML das notas novas do período, um lote por chamada { de, ate, apos }. Devolve { processadas, restantes, apos }: repita com apos até restantes = 0. Exige 1052.01.' */
	creditos.sincronizar(req, res);
});
router.post('/reler', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Lê de novo o XML dos documentos { ids }. Exige 1052.01.' */
	creditos.reler(req, res);
});
router.post('/sem_direito', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Marca ou desmarca documentos sem direito a crédito { ids, marcar, motivo (5 a 255 letras, ao marcar) }. Exige 1052.04.' */
	creditos.semDireito(req, res);
});
router.post('/buscar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Pede à Receita os créditos da CBS da raiz do CNPJ { base } (até 4 por dia). Sem a Apuração assistida da CBS contratada para a raiz, 403 com licenca: false (503 com licenca_indisponivel quando a Xkey não respondeu). Exige 1052.02.' */
	creditos.buscar(req, res);
});
router.post('/buscar/:id/verificar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Confere a busca e, concluída, baixa e grava os créditos. Exige 1052.01.' */
	creditos.verificar(req, res);
});
router.post('/importar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Importa o extrato do IBS do portal do Comitê Gestor { base, nome (.json ou .zip), conteudo (base64, até 30 MB) }. Exige 1052.03.' */
	creditos.importar(req, res);
});
router.get('/configuracoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = `Credencial da Receita por raiz de CNPJ (sem o segredo). Com o script_credencial_cbs, cada raiz traz também o último teste
	   (teste: { resultado ACEITA|RECUSADA|SEM_RESPOSTA, rotulo, mensagem, em }), a validade (AAAA-MM-DD ou nulo), producao_confirmada_em,
	   producao_confirmada_por e o resumo da última validação (validacao: { id, situacao, situacao_rotulo, iniciada_em, concluida_em }). Exige 1052.06.` */
	creditos.configuracoes(req, res);
});
router.put('/configuracoes/:base', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = `Grava { client_id, client_secret, ambiente: PRODUCAO|PRODUCAO_RESTRITA, agendado, confirmar_producao }. Sem client_secret, mantém o gravado.
	   Devolve a raiz no formato do GET, com aviso no topo. Com o script_credencial_cbs: credencial nova é testada antes (só o token): recusada pela Receita,
	   422 sem gravar nada (teste no corpo); sem resposta (Receita fora do ar, tempo esgotado ou busca desligada), grava e devolve aviso. Trocar para PRODUCAO
	   exige confirmar_producao: true; sem ele, 422 com confirmar_producao: true e o aviso da produção beta em message. Sem a Apuração assistida da CBS
	   contratada para a raiz, a credencial é gravada sem o teste, com aviso. Exige 1052.06.` */
	creditos.gravarConfiguracao(req, res);
});
router.post('/configuracoes/:base/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = `Testa a credencial da Receita pedindo só o token (não gasta a cota do dia); responde 200 nos três resultados. Corpo opcional
	   { client_id, client_secret }: testa sem gravar nada. Sem corpo: testa a credencial gravada e grava o resultado (aparece em Configurar e no Painel da CBS).
	   Devolve { resultado ACEITA|RECUSADA|SEM_RESPOSTA, rotulo, mensagem, em, gravada }. 404 empresa não liberada, 409 sem o script_credencial_cbs (sem_script),
	   422 só um dos dois campos ou sem credencial gravada; 403 com licenca: false sem a Apuração assistida da CBS contratada para a raiz (503 com
	   licenca_indisponivel quando a Xkey não respondeu). Exige 1052.06.` */
	creditos.testarCredencial(req, res);
});
router.post('/configuracoes/:base/validacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = `Valida a integração com a Receita, em segundo plano. Corpo opcional { modo }. modo PRODUCAO_RESTRITA (padrão): só na produção restrita;
	   token, créditos, débitos, pagamentos e recolhimentos (pelas rotinas normais) e um DARF de cada tipo (PCONT do período anterior e RAD de uma nota aguardando o
	   fornecedor, se houver). modo PRODUCAO_LEITURA: só na Produção e só pelo Acesso restrito (403 com restrito para os demais); token e as quatro buscas, nunca DARF;
	   exige uma validação CONCLUIDA na produção restrita da raiz (422 com sem_restrita); sem o script_credencial_cbs_2, 409 (sem_script). Devolve { id }.
	   Só supervisor ou acesso restrito (403 para os demais, sem permissão própria). 422 com modo inválido, fora do ambiente do modo ou sem credencial gravada; 409 com uma
	   validação em andamento na raiz (validacao), com a busca desligada no servidor (desligado) ou sem o script_credencial_cbs (sem_script); 403 com licenca: false
	   sem a Apuração assistida da CBS contratada para a raiz (503 com licenca_indisponivel quando a Xkey não respondeu).`
	   #swagger.parameters['body'] = { in: 'body', required: false, schema: { modo: 'PRODUCAO_RESTRITA' } } */
	creditos.iniciarValidacao(req, res);
});
router.get('/configuracoes/:base/validacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = `Última validação da integração da raiz: { id, situacao EM_ANDAMENTO|CONCLUIDA|COM_FALHAS, ambiente, modo PRODUCAO_RESTRITA|PRODUCAO_LEITURA,
	   modo_rotulo, iniciada_em, concluida_em, iniciada_por, passos: [{ passo, rotulo, situacao PENDENTE|EM_ANDAMENTO|OK|FALHOU|PULADO, inicio, fim, segundos,
	   estimado_segundos (média das validações anteriores ou o tEASegundos), estimado_origem HISTORICO|RECEITA, estimado_receita, http, mensagem, tamanho }] }
	   (sem as respostas; o modo somente leitura não tem os passos de DARF). Nunca validou: { id: null, passos: [] }. Exige 1052.06.` */
	creditos.validacao(req, res);
});
router.get('/configuracoes/:base/validacao/:id/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Relatório da validação para baixar (JSON com o modo, os passos, os tempos e as respostas brutas da Receita, sem token, sem ClientSecret e sem URL assinada; Content-Disposition validacao-cbs-RAIZ-ID.json). 404 de outra raiz. Exige 1052.06.' */
	creditos.relatorioValidacao(req, res);
});
router.delete('/configuracoes/:base/credencial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Remove a credencial e desliga a busca diária (o último teste e a validade saem junto). Devolve a raiz no formato do GET. Exige 1052.06.' */
	creditos.removerCredencial(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = `Créditos por documento: tributo (CBS|IBS), de/ate (emissão), empresa, situacao (ou DIVERGENTES), texto, avancado, colunas, ordem, offset,
	   limit (-1 = todos), somente_total=1. Devolve os totais do filtro. Só as empresas liberadas ao usuário. Exige 1052.01.` */
	creditos.index(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Prévia do documento (tributo=CBS|IBS): valores, avisos, itens do XML, créditos informados pelo fisco e estornos. Exige 1052.01.' */
	creditos.read(req, res);
});

module.exports = router;
