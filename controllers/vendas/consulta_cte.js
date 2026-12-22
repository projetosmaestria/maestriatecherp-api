const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/consulta_cte');
const sysnf = require('../../services/fiscal/sysnf');

/*
 * Venda e Faturamento > Vendas > Consulta CTE (TFRM_ConsultaCTE do desktop): só a parte HTTP. As regras ficam em
 * services/vendas/consulta_cte.
 *
 *   GET    /consulta_cte/opcoes        empresas, séries, transações, situações e o período inicial
 *   GET    /consulta_cte               lista (texto, empresa, de, ate, transacao, serie, cancelamento, situacoes, ordem, offset, limit)
 *   GET    /consulta_cte/:id           detalhe com as abas do desktop e o que impede excluir
 *   GET    /consulta_cte/:id/xml       XML guardado do CT-e (tipo=carta: o da carta de correção)
 *   DELETE /consulta_cte/:id           exclui o CT-e não transmitido ou rejeitado
 *   GET    /consulta_cte/:id/previa_emissao   pendências do cadastro antes de transmitir (SysNF)
 *   POST   /consulta_cte/:id/transmitir       transmite o CT-e pelo SysNF
 *   POST   /consulta_cte/:id/consultar_sefaz  consulta a situação na SEFAZ e atualiza o CT-e
 *   GET    /consulta_cte/:id/dacte            DACTE em PDF
 * Permissões do desktop (033 - Faturamento - Consultas): 033.01 para a tela; a exclusão exige 033.04 e 033.09, como o
 * btnExcluir; 033.22 mostra o total de registros; transmitir e consultar na SEFAZ exigem 033.20 (como o desktop) e o DACTE
 * 033.02 (btnImprimir). Só os CT-e das empresas liberadas ao usuário.
 */

const { PERMISSOES, NOMES_PERMISSOES } = servico.tabelas;
const tela = criarTela({
	nome: 'Consulta CTE',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 033 - Faturamento - Consultas',
	permissoes: { acessar: PERMISSOES.consultar, dacte: PERMISSOES.dacte, transmitir: PERMISSOES.transmitir, excluir_saida: PERMISSOES.excluir_saida, excluir_entrada: PERMISSOES.excluir_entrada, totalizar: PERMISSOES.totalizar },
	nomes: NOMES_PERMISSOES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
	acessar: 'consultar os CT-e',
});

const contexto = async (req) => ({ filiais: await filiais.condicao(req, 'c.LIG_ID_FILIAL'), filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL') });
const podeDe = (u) => ({
	excluir: Boolean(u.pode.excluir_saida && u.pode.excluir_entrada), totalizar: Boolean(u.pode.totalizar),
	transmitir: Boolean(u.pode.transmitir), consultar_sefaz: Boolean(u.pode.transmitir), dacte: Boolean(u.pode.dacte),
});

module.exports.opcoes = tela.rota('carregar as opções', {}, async (req, res, usuario) => {
	res.json({ ...(await servico.consulta.opcoes(await contexto(req))), pode: podeDe(usuario) });
});

module.exports.index = tela.rota('consultar os CT-e', {}, async (req, res) => {
	res.json(await servico.consulta.listar(req.query, await contexto(req)));
});

module.exports.detalhe = tela.rota('carregar o CT-e', {}, async (req, res, usuario) => {
	const d = await servico.consulta.detalhe(req.params.id, await contexto(req));
	res.json({ ...d, usa_sysnf: await sysnf.cte.usaSysnf(d.empresa), pode: podeDe(usuario) });
});

module.exports.xml = tela.rota('baixar o XML do CT-e', {}, async (req, res) => {
	const r = await servico.consulta.xml(req.params.id, req.query.tipo === 'carta' ? 'carta' : 'cte', await contexto(req));
	res.set('Content-Type', 'application/xml; charset=utf-8').set('Content-Disposition', `attachment; filename="${r.nome.replace(/[^\w.-]/g, '')}"`).send(r.conteudo);
});

// As duas permissões de exclusão do desktop (saída e entrada) são exigidas juntas, como no btnExcluir
module.exports.excluir = tela.rota('excluir o CT-e', { exige: 'excluir_saida', acao: 'excluir CT-e' }, async (req, res, usuario) => {
	if (!usuario.pode.excluir_entrada) {
		return res.status(403).json({ message: `Você não tem permissão para excluir CT-e.<br><br><b>Solicite a um supervisor a liberação da permissão</b> ${NOMES_PERMISSOES['033.09']} (033.09).`, permissao: '033.09' });
	}
	const r = await servico.gravacao.excluir(req.params.id, await contexto(req));
	const c = r.cte;
	await auditoria.logDesktop(req, '3', `Exclusão cadastro CTE código: ${c.id}`);
	await auditoria.registrar(req, {
		tabela: 'cad_cte', entidade: 'CT-e', registroId: c.id, acao: 'E',
		antes: { numero: c.numero, serie: c.serie, emissao: c.emissao, situacao: c.situacao_nome, tomador: c.tomador_nome, total: c.total_prestacao, titulos: r.titulos.join(', ') },
		depois: {}, rotulos: { numero: 'Número', serie: 'Série', emissao: 'Emissão', situacao: 'Situação', tomador: 'Tomador', total: 'Total da prestação', titulos: 'Títulos excluídos' },
		descricao: `CT-e ${c.serie ? `${c.serie}-` : ''}${c.numero} excluído`,
	});
	return res.json({ excluido: c.id, titulos: r.titulos, message: `CT-e ${c.numero || c.id} excluído.` });
});

// ------------------------------------------------------------------ SysNF (transmitir, consultar na SEFAZ, DACTE)

/** Erro do SysNF (ErroDocumento) com o status e o que a tela precisa; o resto segue para o tratamento da tela (500). */
function responderSysnf(res, e) {
	if (!e || !Number(e.status) || Number(e.status) < 400) throw e;
	return res.status(e.status).json({
		message: e.message, erros: Array.isArray(e.erros) && e.erros.length ? e.erros : [e.message],
		situacao: e.situacao || null, codigo: e.codigo || null, chave_acesso: e.chave_acesso || null,
	});
}

const rotulo = (c) => `${c.serie ? `${c.serie}-` : ''}${String(c.numero || c.id).padStart(9, '0')}`;

module.exports.previaEmissao = tela.rota('conferir o CT-e antes de transmitir', { exige: 'transmitir', acao: 'transmitir CT-e' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cte.previa(c.id);
		return res.json(r);
	} catch (e) { return responderSysnf(res, e); }
});

module.exports.transmitir = tela.rota('transmitir o CT-e', { exige: 'transmitir', acao: 'transmitir CT-e' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cte.emitir(c.id);
		await auditoria.logDesktop(req, '5', `TRANSMISSÃO DE CT-e PELO SYSNF: ${rotulo(c)}; AUTORIZADO; Chave: ${r.chave_acesso}; Protocolo: ${r.protocolo || ''}; Ambiente: ${r.ambiente === 'producao' ? 'Produção' : 'Homologação'}`);
		await auditoria.registrar(req, {
			tabela: 'cad_cte', entidade: 'CT-e', registroId: c.id, acao: 'A',
			antes: { situacao: c.situacao_nome }, depois: { situacao: 'Autorizado', chave: r.chave_acesso, protocolo: r.protocolo || '' },
			rotulos: { situacao: 'Situação', chave: 'Chave de acesso', protocolo: 'Protocolo' }, descricao: `CT-e ${rotulo(c)} transmitido e autorizado`,
		});
		return res.json(r);
	} catch (e) {
		if (e && e.situacao) await auditoria.logDesktop(req, '5', `TRANSMISSÃO DE CT-e PELO SYSNF: ${rotulo(c)}; Situação: ${sysnf.cte.SITUACOES[e.situacao] || e.situacao}; ${String(e.message || '').slice(0, 600)}`);
		return responderSysnf(res, e);
	}
});

module.exports.consultarSefaz = tela.rota('consultar o CT-e na SEFAZ', { exige: 'transmitir', acao: 'consultar CT-e na SEFAZ' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cte.consultar(c.id);
		await auditoria.logDesktop(req, '5', `CONSULTA/ATUALIZAÇÃO DE CONHECIMENTO DE TRANSPORTE ELETRÔNICO CT-e PELO SYSNF: ${rotulo(c)}; SEFAZ: ${r.situacao_sefaz}${r.atualizado ? `; atualizado para ${sysnf.cte.SITUACOES[r.situacao] || r.situacao}` : ''}`);
		if (r.atualizado) {
			await auditoria.registrar(req, {
				tabela: 'cad_cte', entidade: 'CT-e', registroId: c.id, acao: 'A',
				antes: { situacao: c.situacao_nome }, depois: { situacao: sysnf.cte.SITUACOES[r.situacao] || r.situacao },
				rotulos: { situacao: 'Situação' }, descricao: `CT-e ${rotulo(c)} atualizado pela consulta na SEFAZ`,
			});
		}
		return res.json(r);
	} catch (e) { return responderSysnf(res, e); }
});

module.exports.dacte = tela.rota('gerar o DACTE', { exige: 'dacte', acao: 'imprimir o DACTE' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cte.dacte(c.id);
		return res.set('Content-Type', r.tipo).set('Content-Disposition', `inline; filename="${r.nome.replace(/[^\w.-]/g, '')}"`).send(r.buffer);
	} catch (e) { return responderSysnf(res, e); }
});
