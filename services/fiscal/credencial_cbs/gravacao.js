const b = require('../dfe/banco');
const configuracao = require('../credito_ibscbs/configuracao');
const { PRI, existe, ErroCredencial } = require('./estrutura');
const regras = require('./regras');
const teste = require('./teste');
const licenca = require('../credito_ibscbs/licenca');

/*
 * Gravar a configuração da credencial (PUT /credito_ibscbs/configuracoes/:base) com o teste ao gravar (decisão 4) e a
 * confirmação da produção (decisão 14). Sem o script_credencial_cbs, grava como antes.
 *
 *   - Credencial nova: testada antes. RECUSADA → 422 sem gravar nada; SEM_RESPOSTA → grava e devolve o aviso; ACEITA →
 *     grava com o teste registrado. A validade e o aviso dela recomeçam com a credencial nova.
 *   - Trocar o ambiente para PRODUCAO exige confirmar_producao: true (sem ele, 422 com confirmar_producao: true e o aviso);
 *     grava quem e quando confirmou. Voltar para a produção restrita não pede confirmação (e limpa a confirmação).
 */

/** Devolve { antes, depois, credencialTrocada, teste, aviso, producaoConfirmada }. */
async function gravar(req, base, dados = {}, opcoes = {}) {
	if (!(await existe())) return configuracao.gravar(req, base, dados);
	const [antes] = await require('./tela').completar([await configuracao.ler(req, base)]);
	const atual = antes;
	const ambiente = dados.ambiente === undefined ? atual.ambiente : dados.ambiente;
	const confirmar = dados.confirmar_producao === true || dados.confirmar_producao === 'S';
	const paraProducao = ambiente === 'PRODUCAO' && atual.ambiente !== 'PRODUCAO';
	if (paraProducao && !confirmar) throw new ErroCredencial(422, regras.AVISO_PRODUCAO, { confirmar_producao: true });

	const id = String(dados.client_id || '').trim();
	const segredo = String(dados.client_secret || '').trim();
	let r = null;
	// Sem o contrato da Apuração CBS a credencial é gravada sem o teste (o teste chama a Receita; docs/fiscal/fase3_cbs.md)
	const semContrato = id && segredo ? !(await licenca.contratada(base, { env: opcoes.env })) : false;
	// Só testa o par completo e de tamanho válido; o resto das conferências fica com configuracao.gravar
	if (id && segredo && id.length <= 300 && segredo.length <= 500 && !semContrato) {
		r = await teste.testar({ id, segredo }, opcoes);
		if (r.resultado === 'RECUSADA') throw new ErroCredencial(422, `${r.mensagem} Nada foi gravado.`, { teste: teste.publico(r) });
	}
	const g = await configuracao.gravar(req, base, dados, async (t, info) => {
		if (info.credencialTrocada) {
			await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET CREDENCIAL_VALIDADE = NULL, CREDENCIAL_VALIDADE_AVISADA = NULL WHERE CNPJ_BASE = :base`, { base }, t);
			if (r) await teste.registrar(base, r, t);
		}
		if (info.ambiente === 'PRODUCAO' && info.ambienteAntes !== 'PRODUCAO') {
			await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET PRODUCAO_CONFIRMADA_EM = NOW(), PRODUCAO_CONFIRMADA_POR = :u WHERE CNPJ_BASE = :base`, { base, u: Number(req.userId) || null }, t);
		} else if (info.ambiente !== 'PRODUCAO') {
			await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET PRODUCAO_CONFIRMADA_EM = NULL, PRODUCAO_CONFIRMADA_POR = NULL WHERE CNPJ_BASE = :base`, { base }, t);
		}
	});
	// Antes e depois com o teste e a confirmação da produção (log e resposta)
	const [depois] = await require('./tela').completar([await configuracao.ler(req, base)]);
	return {
		...g, antes: { ...g.antes, ...antes }, depois, teste: r ? teste.publico(r) : null, producaoConfirmada: paraProducao,
		aviso: semContrato ? `A credencial foi gravada sem teste: ${licenca.mensagem(base)}`
			: (r && r.resultado === 'SEM_RESPOSTA' ? `Não foi possível confirmar a credencial com a Receita agora: ${r.mensagem} A credencial foi gravada; use "Testar credencial" mais tarde.` : null),
	};
}

module.exports = { gravar };
