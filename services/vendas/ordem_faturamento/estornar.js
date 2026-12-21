const b = require('../../financeiro/baixa/banco');
const helper = require('../../../utils/helper.util');
const notificacao = require('../../../utils/notificacao');
const auditoria = require('../../../utils/auditoria');
const exclusao = require('../../financeiro/faturamento_exclusao');
const regras = require('./regras');
const fr = require('./faturar_regras');
const faturar = require('./faturar');

/*
 * Estornar a Ordem de Faturamento (330.07) pelo SAX Web — decisão 13 de 20/12/2026 (docs/ordem_faturamento/
 * 02_faturar_estornar.md). Como o btnEstornarClick do desktop (VENDAS/OrdensFatur.pas), nota a nota pela mesma exclusão
 * do Gerenciador de faturamentos (services/financeiro/faturamento_exclusao.js), cada uma na sua transação: estoque,
 * títulos, situação dos pedidos recalculada, parcela do contrato daquela nota liberada e a nota tirada da ordem.
 * Nota que não pode ser excluída (NF-e transmitida, título pago, balanço sem a 033.43...) fica e é listada, sem impedir
 * as outras; a ordem volta para "em aberto" só quando não sobra nota dela. Em segundo plano, com o aviso no sino e a
 * mesma trava do faturar.
 */

const PERMISSAO_BALANCO = { codigo: '033.43', nome: 'Excluir Faturamento Lançado Anterior Ao Balanço' };

const num = (v) => Number(v) || 0;
const { ErroOrdem } = regras;

/** Exclui uma nota da ordem; devolve null (excluída) ou o motivo de ter ficado. */
async function estornarNota(codigo, { req, podeBalanco }) {
	const { notas, bloqueios, balancos } = await exclusao.analisar([codigo]);
	if (!notas.length) return 'Faturamento não encontrado.';
	const nota = notas[0];
	if (nota.ent_sai === 'E') return 'É um faturamento de entrada.';
	if (bloqueios.length) return bloqueios[0].motivos.join(', ');
	if (balancos.length && !podeBalanco) {
		return `lançada antes do balanço ${balancos[0].balanco.codigo} encerrado em ${balancos[0].balanco.encerramento} (falta a permissão ${PERMISSAO_BALANCO.nome} - ${PERMISSAO_BALANCO.codigo})`;
	}
	try {
		await exclusao.excluir(notas, { req });
	} catch (e) {
		return fr.motivoDoErro(e);
	}
	await exclusao.auditar(req, notas);
	return null;
}

async function processar(estado, { ordem, notas, req, liberarTrava }) {
	try {
		const podeBalanco = await helper.verificarPermissao(PERMISSAO_BALANCO.codigo, req.userId);
		for (const n of notas) {
			const descricao = `${n.SERIE_NOME || 'série ?'}-${num(n.NUMERO_NF)}`;
			let motivo;
			try {
				motivo = await estornarNota(num(n.FATUR), { req, podeBalanco });
			} catch (e) {
				console.error(`Estorno da ordem ${num(ordem.CODIGO)}: erro na nota ${num(n.FATUR)}:`, e);
				motivo = fr.motivoDoErro(e);
			}
			if (motivo) estado.pendencias.push({ nota: num(n.FATUR), descricao, pedido: num(n.PEDIDO), motivo });
			else estado.notas.push({ nota: num(n.FATUR), descricao, pedido: num(n.PEDIDO), total: num(n.TOTAL_NF) });
			estado.feitos += 1;
			await notificacao.atualizar(estado.notificacao, { parametros: estado, mensagem: `Estornando a ordem ${num(ordem.CODIGO)}: ${estado.feitos} de ${estado.total}.` }).catch(() => null);
		}
		const atual = await faturar.lerOrdem(ordem.CODIGO);
		estado.situacao_ordem = String((atual && atual.SITUACAO) || '').trim();
		estado.restantes = (await faturar.notasDaOrdem(ordem.CODIGO)).length;

		if (estado.notas.length) {
			await auditoria.registrar(req, {
				tabela: 'ordens_fatur', entidade: 'Ordem de faturamento', registroId: helper.verificarCodificarPk(num(ordem.CODIGO)), acao: 'A',
				rotulos: { situacao: 'Situação', notas: 'Notas excluídas' },
				antes: { situacao: regras.SITUACOES[String(ordem.SITUACAO).trim()] || String(ordem.SITUACAO), notas: '' },
				depois: { situacao: regras.SITUACOES[estado.situacao_ordem] || estado.situacao_ordem, notas: estado.notas.map((x) => x.descricao).join(', ') },
				descricao: `Estorno da ordem ${num(ordem.CODIGO)} pelo MaestriaTech: ${estado.notas.length} nota(s) excluída(s)${estado.pendencias.length ? `, ${estado.pendencias.length} não excluída(s)` : ''}`,
			});
		}
		// Mesmos textos do desktop (OrdensFatur.pas, btnEstornarClick)
		await auditoria.logDesktop(req, '5', `ESTORNO DA ORDEM DE FATURAMENTO - Cód.: ${num(ordem.CODIGO)}; Empresa: ${num(ordem.FILIAL)}; Transação: ${num(ordem.TRANSACAO)}; Data de cadastro: ${String(ordem.DATA_CADASTRO instanceof Date ? ordem.DATA_CADASTRO.toISOString() : ordem.DATA_CADASTRO || '').slice(0, 10)} (MaestriaTech)`);
		if (estado.pendencias.length) {
			await auditoria.logDesktop(req, '5', `FATURAMENTOS NÃO EXCLUÍDOS ATRAVÉS DO ESTORNO DA ORDEM DE FATUR. - ${estado.pendencias.map((x) => x.descricao).join(', ')}`);
		}

		const titulo = estado.pendencias.length
			? `Ordem ${num(ordem.CODIGO)}: ${estado.notas.length} nota(s) excluída(s), ${estado.pendencias.length} não`
			: `Ordem ${num(ordem.CODIGO)} estornada: ${estado.notas.length} nota(s) excluída(s)`;
		const mensagem = [
			`${estado.notas.length} nota(s) excluída(s)${estado.notas.length ? `: ${estado.notas.slice(0, 30).map((x) => x.descricao).join(', ')}` : ''}.`,
			estado.pendencias.length ? `Não excluídas: ${estado.pendencias.slice(0, 20).map((x) => `${x.descricao} (${x.motivo})`).join('; ')}.` : '',
			estado.situacao_ordem === 'A' ? 'A ordem voltou para em aberto.' : (estado.restantes ? 'A ordem continua faturada porque ainda tem notas.' : ''),
		].filter(Boolean).join(' ');
		await faturar.concluirExecucao(estado, { titulo, mensagem, situacao: estado.notas.length || !estado.pendencias.length ? 'C' : 'E' });
	} catch (e) {
		console.error(`Estorno da ordem ${num(ordem.CODIGO)}: erro em segundo plano:`, e);
		estado.erro = fr.motivoDoErro(e);
		await faturar.concluirExecucao(estado, { titulo: `Ordem ${num(ordem.CODIGO)}: estorno interrompido`, mensagem: `${estado.notas.length} nota(s) excluída(s) antes do erro: ${estado.erro}`, situacao: 'E' });
	} finally {
		liberarTrava();
	}
}

/**
 * POST /ordem_faturamento/:id/estornar — exclui em segundo plano as notas que a ordem gerou (todas, ou só as de
 * `corpo.notas`, códigos codificados ou não). 422 se a ordem estiver cancelada ou sem notas; 409 se já houver uma
 * execução. Devolve { notificacao, total }.
 */
async function iniciar(id, corpo, req) {
	const ordem = await faturar.ordemDoUsuario(id, req);
	const situacao = String(ordem.SITUACAO || '').trim();
	if (situacao === 'C') throw new ErroOrdem('invalido', `A ordem ${num(ordem.CODIGO)} está cancelada: não há o que estornar.`);
	let notas = await faturar.notasDaOrdem(ordem.CODIGO);
	const escolhidas = Array.isArray(corpo && corpo.notas) ? new Set(corpo.notas.map((v) => num(helper.verificarDecodificarPk(v)) || num(v)).filter(Boolean)) : null;
	if (escolhidas && escolhidas.size) notas = notas.filter((n) => escolhidas.has(num(n.FATUR)));
	if (!notas.length) throw new ErroOrdem('invalido', `A ordem ${num(ordem.CODIGO)} não tem notas a estornar.`);
	// Da última para a primeira (a mais recente sai antes)
	notas = [...notas].reverse();

	const liberarTrava = faturar.travar(ordem.CODIGO, 'estornar');
	try {
		await faturar.encerrarAbandonadas(ordem.CODIGO);
		const estado = {
			operacao: 'estornar', ordem: num(ordem.CODIGO), total: notas.length, feitos: 0, notas: [], pendencias: [],
			inicio: notificacao.agora().dataHora, usuario: num(req.userId),
		};
		estado.notificacao = await notificacao.criar(req.userId, {
			tipo: faturar.TIPO_NOTIFICACAO, titulo: `Estornando a ordem ${num(ordem.CODIGO)}`, mensagem: `Estornando a ordem ${num(ordem.CODIGO)}: 0 de ${notas.length}.`,
			link: faturar.LINK(ordem.CODIGO), registroTabela: 'ordens_fatur', registroId: num(ordem.CODIGO), situacao: 'P', parametros: estado,
		});
		setImmediate(() => processar(estado, { ordem, notas, req, liberarTrava }));
		return { notificacao: estado.notificacao, total: notas.length, message: `Estorno da ordem ${num(ordem.CODIGO)} iniciado: ${notas.length} nota(s). O sino avisa quando terminar.` };
	} catch (e) {
		liberarTrava();
		throw e;
	}
}

module.exports = { iniciar, processar, estornarNota, PERMISSAO_BALANCO };
