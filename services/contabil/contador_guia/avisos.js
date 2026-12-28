const nodemailer = require('nodemailer');
const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametrosCliente = require('../../../utils/parametros_cliente');
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Avisos das guias (decisão 8 da etapa 6): no sino de quem pode gerar a conta a pagar daquela empresa (ou dos supervisores, se
 * não houver ninguém) quando a guia chega e 3 dias antes do vencimento, se ainda não foi paga. Com e-mails informados em
 * Parâmetros da empresa, o mesmo aviso sai por e-mail, com o PDF. Falha de aviso nunca impede a gravação.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const n = (v) => Number(v) || 0;
const PERMISSAO = '1076.04';
const EMAIL = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;
const TIPO = { chegada: 'CONTADOR_GUIA', vencimento: 'CONTADOR_GUIA_PRAZO' };
const SEM_COLUNA = /Unknown column|doesn't exist/i;

const real = () => ({
	criar: require('../../../utils/notificacao').criar,
	smtp: require('../../../controllers/financeiro/faturamento_acoes').smtpDaEmpresa,
	enviar: (transporte, mensagem) => nodemailer.createTransport(transporte).sendMail(mensagem),
});

/** Usuários da empresa que geram a conta desta filial; sem nenhum, os supervisores. O contador nunca entra. */
async function destinatarios(filial) {
	const ativo = "v.ATIVO = 'S' AND v.ACESSO = 'S' AND v.BLOQUEADO <> 'S'";
	const comFilial = (contador) => b.consultar(`SELECT v.CODIGO codigo FROM ${PUB()}.cad_vend v WHERE ${ativo}${contador}
		AND EXISTS (SELECT 1 FROM ${PRI()}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = :permissao)
		AND EXISTS (SELECT 1 FROM ${PRI()}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :filial)`, { permissao: PERMISSAO, filial });
	const supervisores = (contador) => b.consultar(`SELECT v.CODIGO codigo FROM ${PUB()}.cad_vend v WHERE ${ativo}${contador} AND v.SUPERVISOR = 'S'`);
	const semContador = " AND v.TIPO_ACESSO <> 'CONTADOR'";
	const buscar = async (consultar) => { try { return await consultar(semContador); } catch (e) { if (SEM_COLUNA.test(e.message)) return consultar(''); throw e; } };
	const linhas = await buscar(comFilial);
	return (linhas.length ? linhas : await buscar(supervisores)).map((l) => n(l.codigo));
}

async function emails(filial) {
	if (!(await parametrosCliente.colunasExistentes('empresa_parametros', ['guia_aviso_email'])).length) return [];
	const [p] = await b.consultar(`SELECT guia_aviso_email e FROM ${PRI()}.empresa_parametros WHERE empresa_id = :filial LIMIT 1`, { filial });
	return [...new Set(String((p && p.e) || '').split(/[;,]/).map((x) => x.trim()).filter((x) => EMAIL.test(x)))].slice(0, 5);
}

async function enviarEmail(guia, titulo, mensagem, deps) {
	const para = await emails(n(guia.filial));
	if (!para.length) return false;
	const smtp = await deps.smtp(n(guia.filial));
	if (smtp.erro) throw new Error(smtp.erro);
	const [a] = await b.consultar(`SELECT NOME nome, ARQUIVO conteudo FROM ${PRI()}.contador_arquivo WHERE GUIA_ID = :id ORDER BY ID DESC LIMIT 1`, { id: n(guia.codigo) });
	await deps.enviar(smtp.transporte, { from: smtp.de, to: para, subject: titulo, text: `${mensagem}\n\nMensagem automática do MaestriaTech.`, attachments: a ? [{ filename: a.nome, content: Buffer.from(a.conteudo) }] : [] });
	return true;
}

const detalhe = (g) => [`${regras.nomeGuia(g)} de ${regras.mesBr(g.competencia)}`, g.empresa].filter(Boolean).join(', ');
const aviso = (guia, tipo, titulo, mensagem, registroId) => ({ tipo, titulo: titulo.slice(0, 150), mensagem, link: `accounting/tax_guides/view/${n(guia.codigo)}`, registroTabela: 'contador_guia', registroId: String(registroId) });

/** Guia que acabou de chegar (linha de consulta.lerLinha). tituloExcluido = conta a pagar que saiu com a substituição. */
async function chegada(guia, { usuario, substituida = null, tituloExcluido = null } = {}, deps = real()) {
	const titulo = `${substituida ? 'Guia corrigida' : 'Guia nova'}: ${detalhe(guia)}`;
	const mensagem = [`Valor de R$ ${regras.moeda(guia.valor)}, vence em ${regras.br(guia.vencimento)}.`, substituida ? 'Ela substitui a guia enviada antes.' : '',
		tituloExcluido ? `A conta a pagar ${tituloExcluido}, da guia anterior, foi excluída.` : '', 'Confira e gere a conta a pagar em Contábil e Escrita > Guias e impostos.'].filter(Boolean).join(' ');
	try {
		for (const u of (await destinatarios(n(guia.filial))).filter((x) => x !== n(usuario))) await deps.criar(u, aviso(guia, TIPO.chegada, titulo, mensagem, guia.codigo));
	} catch (e) { console.error('[Guias e impostos] aviso no sino:', e.message); }
	try { await enviarEmail(guia, titulo, mensagem, deps); } catch (e) { console.error('[Guias e impostos] aviso por e-mail:', e.message); }
}

/** Todo dia: guias que vencem em até 3 dias e ainda não foram pagas. Um aviso por usuário, guia e vencimento. */
async function vencimentos({ hoje = regras.hojeSP(), deps = real() } = {}) {
	const guias = await b.consultar(`SELECT ${consulta.SELECT()} ${consulta.FROM()} WHERE g.SITUACAO = 'ATIVA' AND g.VENCIMENTO BETWEEN :hoje AND DATE_ADD(:hoje, INTERVAL ${regras.DIAS_AVISO} DAY)
		AND NOT (p.CODIGO IS NOT NULL AND (IFNULL(p.VALOR_PAGO, 0) > 0 OR p.DATA_PGTO > '1900-01-01')) ORDER BY g.VENCIMENTO, g.ID`, { hoje });
	if (!guias.length) return { avisos: 0 };
	await require('../../../utils/notificacao').garantirEstrutura();
	let avisos = 0;
	for (const g of guias) {
		try {
			const registro = `${n(g.codigo)}:${g.vencimento}`;
			const feitos = new Set((await b.consultar(`SELECT USUARIO_ID usuario FROM ${bancoEmpresa.banco('xlog')}.avisoslog WHERE TIPO = :tipo AND REGISTRO_TABELA = 'contador_guia' AND REGISTRO_ID = :registro`, { tipo: TIPO.vencimento, registro })).map((l) => n(l.usuario)));
			const faltam = (await destinatarios(n(g.filial))).filter((u) => !feitos.has(u));
			const titulo = `Guia vence ${g.vencimento === hoje ? 'hoje' : `em ${regras.br(g.vencimento)}`}: ${detalhe(g)}`;
			const mensagem = `Valor de R$ ${regras.moeda(g.valor)}. ${g.situacao === 'GERADA' ? `A conta a pagar ${n(g.titulo)} ainda não foi paga.` : 'A conta a pagar ainda não foi gerada.'}`;
			for (const u of faltam) { await deps.criar(u, aviso(g, TIPO.vencimento, titulo, mensagem, registro)); avisos++; }
			if (faltam.length && !feitos.size) await enviarEmail(g, titulo, mensagem, deps);
		} catch (e) { console.error(`[Guias e impostos] aviso da guia ${n(g.codigo)}:`, e.message); }
	}
	return { avisos };
}

module.exports = { chegada, vencimentos, destinatarios, emails, TIPO, PERMISSAO };
