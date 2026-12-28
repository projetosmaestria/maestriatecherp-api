const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { usuariosDoLado } = require('../contador_pendencia/avisos');
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Avisos dos documentos no sino: ao chegar, para o outro lado; 30 dias antes da validade, para os dois. Recebe quem pode enviar
 * documentos (1077.04) e tem a empresa liberada; na empresa, sem ninguém, os supervisores. Documento de folha pede também a
 * 1077.06. Falha de aviso nunca impede a gravação.
 */

const n = (v) => Number(v) || 0;
const PERMISSAO = '1077.04';
const TIPO = { envio: 'CONTADOR_DOCUMENTO', validade: 'CONTADOR_DOCUMENTO_VALIDADE' };
const real = () => ({ criar: require('../../../utils/notificacao').criar });

const destinatarios = (d, lado, hoje) => usuariosDoLado(lado, d.filial, [PERMISSAO, ...(regras.restrita(d.categoria) ? [consulta.PERMISSAO_FOLHA] : [])], hoje);
const aviso = (d, tipo, titulo, mensagem, registroId) => ({ tipo, titulo: titulo.slice(0, 150), mensagem: mensagem.slice(0, 500), link: `accounting/accountant_documents/view/${n(d.codigo)}`, registroTabela: 'contador_documento', registroId: String(registroId) });

/** Avisa o outro lado do documento que `lado` enviou. Devolve quantos foram avisados (nulo = o aviso falhou). */
async function envio(d, { lado, usuario }, deps = real()) {
	try {
		const para = (await destinatarios(d, regras.outro(lado))).filter((x) => x !== n(usuario));
		const mensagem = [d.empresa, regras.CATEGORIAS[d.categoria], regras.mesBr(d.mes)].filter(Boolean).join(' · ');
		for (const u of para) await deps.criar(u, aviso(d, TIPO.envio, `Novo documento: ${d.titulo}`, mensagem, d.codigo));
		return para.length;
	} catch (e) {
		console.error('[Documentos do contador] aviso no sino:', e.message);
		return null;
	}
}

/** Todo dia: documentos que vencem nos próximos 30 dias. Um aviso por usuário, documento e validade. */
async function validades({ hoje = regras.hojeSP(), deps = real() } = {}) {
	const lista = await b.consultar(`SELECT ${consulta.SELECT()} ${consulta.FROM()} WHERE d.VALIDADE BETWEEN :hoje AND DATE_ADD(:hoje, INTERVAL ${regras.DIAS_AVISO} DAY) ORDER BY d.VALIDADE, d.ID`, { hoje });
	if (!lista.length) return { avisos: 0 };
	await require('../../../utils/notificacao').garantirEstrutura();
	let avisos = 0;
	for (const d of lista) {
		try {
			const registro = `${n(d.codigo)}:${d.validade}`;
			const feitos = new Set((await b.consultar(`SELECT USUARIO_ID usuario FROM ${bancoEmpresa.banco('xlog')}.avisoslog WHERE TIPO = :tipo AND REGISTRO_TABELA = 'contador_documento' AND REGISTRO_ID = :registro`, { tipo: TIPO.validade, registro })).map((l) => n(l.usuario)));
			const faltam = regras.dias(d.validade, hoje);
			const quando = faltam === 0 ? 'hoje' : faltam === 1 ? 'amanhã' : `em ${faltam} dias`;
			const para = new Set([...(await destinatarios(d, 'EMPRESA', hoje)), ...(await destinatarios(d, 'CONTADOR', hoje))]);
			for (const u of [...para].filter((x) => !feitos.has(x))) {
				await deps.criar(u, aviso(d, TIPO.validade, `Documento vence ${quando}: ${d.titulo}`, [d.empresa, regras.CATEGORIAS[d.categoria], `Validade: ${regras.br(d.validade)}.`].filter(Boolean).join(' · '), registro));
				avisos++;
			}
		} catch (e) { console.error(`[Documentos do contador] aviso do documento ${n(d.codigo)}:`, e.message); }
	}
	return { avisos };
}

module.exports = { envio, validades, destinatarios, TIPO, PERMISSAO };
