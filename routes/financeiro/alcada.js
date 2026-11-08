var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var alcada = require('../../controllers/financeiro/alcada');

/*
 * Aprovação de contas a pagar por alçadas. Cadastros: <entidade> = niveis | regras | aprovadores | substitutos | motivos.
 */

router.get('/situacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Situação da aprovação por alçada de vários títulos a pagar (selo da listagem): <code>?codigos=1,2,3</code> (até 500). Devolve um objeto por código: situacao (A a aprovar, P pendente, R reprovado, AP autorizado a pagar, X fora), nível exigido, nível atual e prazo (SLA). Título fora da alçada não aparece.` */
	alcada.situacoes(req, res);
});

router.get('/simular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Simula o nível exigido e a cadeia de aprovação de um título: <code>?valor=&filial=&plano_id=&centro_custo_id=&projeto_id=</code>. Exige 1021.01.` */
	alcada.simular(req, res);
});

router.post('/sincronizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Inclui na aprovação os títulos em aberto das empresas com a alçada ativa lançados desde a data de corte e (re)monta as cadeias pendentes. A rotina agendada faz o mesmo a cada 2 minutos. Exige 1021.03.` */
	alcada.sincronizar(req, res);
});

router.get('/titulos/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Aprovação de um título a pagar: situação, nível exigido, cadeia (etapas com os aprovadores vigentes), trilha com a conferência dos hashes (integra) e pode_decidir. Exige 1022.01 ou ser aprovador de algum nível da cadeia do título.` */
	alcada.titulo(req, res);
});

router.post('/titulos/:id/aprovar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Aprova a etapa atual do título. Só aprovador vigente do nível da etapa (cadastro de aprovadores; supervisor não tem atalho). Com alçada plena, dispensa as etapas seguintes até o nível dele. Concluída a cadeia, o título fica autorizado a pagar (LIBERADO_PAGAMENTO = S). Corpo opcional: origem (WEB/APP), dispositivo. 403 sem vínculo; 409 título alterado (cadeia refeita), já decidido ou fora da aprovação.` */
	alcada.aprovar(req, res);
});

router.post('/titulos/:id/reprovar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Reprova o título (motivo obrigatório, até 1000 caracteres): volta ao Financeiro, que corrige e reenvia. Mesmas regras de quem decide do aprovar.` */
	alcada.reprovar(req, res);
});

router.post('/titulos/:id/pendente', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Envia o título para pendente (dúvida): corpo { duvida (até 1000), destinatario: FINANCEIRO | COMPRADOR | U:<código do usuário>, prazo? (AAAA-MM-DD HH:MM; padrão: parâmetro da empresa, 24 h) }. Mesmas regras de quem decide do aprovar. O SLA continua correndo; o destinatário recebe aviso no sino.` */
	alcada.pendente(req, res);
});

router.post('/titulos/:id/responder', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Responde a dúvida em aberto: corpo { resposta }. Só o destinatário ou quem tem 1022.02. O título volta para a fila do aprovador, que recebe aviso.` */
	alcada.responder(req, res);
});

router.post('/titulos/:id/desfazer', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Desfaz a última ação (aprovar, reprovar ou pendente) do próprio usuário em até 10 segundos. Depois disso, 409: o Financeiro reenvia o título.` */
	alcada.desfazer(req, res);
});

router.get('/titulos/:id/destinatarios', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Opções de destinatário da dúvida do título (Financeiro e o comprador, quando houver). Uma pessoa qualquer vai como U:<código>.` */
	alcada.destinatarios(req, res);
});

router.post('/alertas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Roda agora os alertas da aprovação (prazo de decisão vencido, vencimento sem autorização, dúvida sem resposta no prazo). A rotina agendada roda a cada 15 minutos. Exige 1021.03.` */
	alcada.alertas(req, res);
});

router.post('/titulos/:id/reenviar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Reenvia para aprovação o título reprovado ou sem aprovador: monta uma cadeia nova. Corpo opcional: motivo. Exige 1022.02.` */
	alcada.reenviar(req, res);
});

router.get('/:entidade', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Lista um cadastro da alçada (niveis, regras, aprovadores, substitutos, motivos), com os nomes dos vínculos. Filtros: ativo (S/N), texto. Exige 1021.01 (os motivos de reprovação não exigem).` */
	alcada.listar(req, res);
});

router.get('/:entidade/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Um registro de um cadastro da alçada. Exige 1021.01.` */
	alcada.ler(req, res);
});

router.post('/:entidade', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Inclui no cadastro da alçada. Níveis: codigo, nome, ordem, valor_min, valor_max (0 = sem teto), horas_sla, ativo. Regras: descricao, filial, plano_id, centro_custo_id, projeto_id (0 = todos), nivel_minimo_id, escalona (0 a 5), ativo. Aprovadores: usuario_id, nivel_id, filial, centro_custo_id, projeto_id, plena (S/N), vigencia_ini, vigencia_fim, ativo. Substitutos: titular_id, substituto_id, inicio, fim, motivo, cancelado. Motivos: descricao, ordem, ativo. 422 com a lista dos problemas. Exige 1021.02; registrado no log de auditoria.` */
	alcada.criar(req, res);
});

router.put('/:entidade/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Altera um registro do cadastro da alçada (mesmos campos do POST). Mudar níveis, regras, aprovadores ou substitutos refaz as cadeias dos títulos aguardando a primeira decisão. Exige 1021.03.` */
	alcada.alterar(req, res);
});

router.delete('/:entidade/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Exclui um registro do cadastro da alçada. Nível em uso (aprovadores, regras ou etapas de títulos) responde 409: o caminho é inativar. Exige 1021.04.` */
	alcada.excluir(req, res);
});

module.exports = router;
