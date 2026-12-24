const auditoria = require('../../utils/auditoria');
const sysnf = require('../../services/fiscal/sysnf');
const { comuns } = require('./sysnf_nfse');

/*
 * Fiscal > NF-e e NFC-e pelo SysNF: só a parte HTTP (permissão, faturamento visível ao usuário, auditoria e resposta). Regras em
 * services/fiscal/sysnf/nfe.js e nfe_payload.js. Rotas /sysnf/nfe/:id/... e /sysnf/nfce/:id/... (routes/fiscal/sysnf.js). O :id é o
 * código do faturamento (cad_nf), codificado como nas demais rotas de faturamento. Permissão 033.20 (Nota Fiscal Eletrônica).
 */

const ROTULOS = { espelho: 'Espelho da NF-e', situacao: 'Situação', chave_acesso: 'Chave de acesso', protocolo: 'Protocolo', ambiente: 'Ambiente', numero: 'Número' };

/** Controller de um documento: servico = sysnf.nfe | sysnf.nfce. */
function controller(servico) {
	const NOME = servico.nome;
	const caminho = (acao) => `/sysnf/${servico.chave}/${acao}`;
	const auditar = (req, codigo, antes, depois, descricao) => auditoria.registrar(req, {
		tabela: 'cad_nf', entidade: `${NOME} (SysNF)`, registroId: codigo, acao: 'A', antes, depois, rotulos: ROTULOS, descricao,
	});
	const pedirFaturamento = (req, res, acao) => comuns.faturamentoDaRequisicao(req, res, acao);

	const c = {};
	c.previa = async (req, res) => {
		try {
			const codigo = await pedirFaturamento(req, res, `conferir a ${NOME}`);
			if (!codigo) return null;
			return res.json(await servico.previa(codigo));
		} catch (e) { return comuns.responderErro(res, e, `GET ${caminho('previa')}`); }
	};
	c.espelho = async (req, res) => {
		try {
			const codigo = await pedirFaturamento(req, res, `gerar o espelho da ${NOME}`);
			if (!codigo) return null;
			const r = await servico.espelho(codigo, { formato: req.query.formato || 'pdf', orientacao: req.query.orientacao });
			const xml = r.formato === 'xml';
			await auditar(req, codigo, {}, { espelho: xml ? 'XML gerado' : 'Impresso' }, `Espelho da ${NOME} ${r.numero} ${xml ? 'gerado em XML' : 'impresso'} (faturamento ${codigo})`);
			res.setHeader('Content-Type', xml ? 'application/xml; charset=utf-8' : 'application/pdf');
			res.setHeader('Content-Disposition', `${xml ? 'attachment' : 'inline'}; filename="${r.nome}"`);
			res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
			return res.send(r.buffer);
		} catch (e) { return comuns.responderErro(res, e, `GET ${caminho('espelho')}`); }
	};
	c.emitir = async (req, res) => {
		try {
			const codigo = await pedirFaturamento(req, res, `emitir a ${NOME}`);
			if (!codigo) return null;
			const r = await servico.emitir(codigo);
			await auditar(req, codigo, { situacao: 'não emitida' }, { situacao: 'autorizada', numero: r.numero, chave_acesso: r.chave_acesso, protocolo: r.protocolo, ambiente: r.ambiente }, `${NOME} ${r.numero} emitida pelo SysNF (faturamento ${codigo})`);
			return res.status(201).json(r);
		} catch (e) { return comuns.responderErro(res, e, `POST ${caminho('emitir')}`); }
	};
	c.consultar = async (req, res) => {
		try {
			const codigo = await pedirFaturamento(req, res, `consultar a ${NOME}`);
			if (!codigo) return null;
			const r = await servico.consultar(codigo, { chave: (req.body || {}).chave_acesso });
			if (r.atualizado) await auditar(req, codigo, {}, { situacao: r.situacao, chave_acesso: r.chave_acesso, protocolo: r.protocolo }, `${NOME} do faturamento ${codigo} atualizada pela consulta à SEFAZ (${r.mensagem})`);
			return res.json(r);
		} catch (e) { return comuns.responderErro(res, e, `POST ${caminho('consultar')}`); }
	};
	c.cancelar = async (req, res) => {
		try {
			const codigo = await pedirFaturamento(req, res, `cancelar a ${NOME}`);
			if (!codigo) return null;
			const r = await servico.cancelar(codigo, { justificativa: (req.body || {}).justificativa });
			await auditar(req, codigo, { situacao: 'autorizada' }, { situacao: 'cancelada', chave_acesso: r.chave_acesso, protocolo: r.protocolo }, `${NOME} do faturamento ${codigo} cancelada pelo SysNF`);
			return res.json(r);
		} catch (e) { return comuns.responderErro(res, e, `POST ${caminho('cancelar')}`); }
	};
	c.corrigir = async (req, res) => {
		try {
			const codigo = await pedirFaturamento(req, res, `enviar carta de correção da ${NOME}`);
			if (!codigo) return null;
			const r = await servico.corrigir(codigo, { correcao: (req.body || {}).correcao });
			await auditar(req, codigo, {}, { situacao: 'carta de correção', protocolo: r.protocolo }, `Carta de correção ${r.sequencia} da ${NOME} do faturamento ${codigo}`);
			return res.status(201).json(r);
		} catch (e) { return comuns.responderErro(res, e, `POST ${caminho('cce')}`); }
	};
	c.pdf = async (req, res) => {
		try {
			const codigo = await pedirFaturamento(req, res, `imprimir a ${NOME}`);
			if (!codigo) return null;
			const r = await servico.pdf(codigo, { formato: req.query.formato, canhoto: req.query.canhoto });
			res.setHeader('Content-Type', 'application/pdf');
			res.setHeader('Content-Disposition', `inline; filename="${r.nome}"`);
			res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
			return res.send(r.buffer);
		} catch (e) { return comuns.responderErro(res, e, `GET ${caminho('pdf')}`); }
	};
	c.xml = async (req, res) => {
		try {
			const codigo = await pedirFaturamento(req, res, `baixar o XML da ${NOME}`);
			if (!codigo) return null;
			const r = await servico.xml(codigo);
			res.setHeader('Content-Type', 'application/xml; charset=utf-8');
			res.setHeader('Content-Disposition', `attachment; filename="${r.nome}"`);
			res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
			return res.send(r.buffer);
		} catch (e) { return comuns.responderErro(res, e, `GET ${caminho('xml')}`); }
	};
	return c;
}

exports.nfe = controller(sysnf.nfe);
exports.nfce = controller(sysnf.nfce);
exports.controller = controller;
