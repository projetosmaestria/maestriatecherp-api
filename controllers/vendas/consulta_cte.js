const helper = require('../../utils/helper.util');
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
 *   GET    /consulta_cte/lote/conferir      confere os CT-e marcados { ids, operacao: transmitir|consultar|recuperar_xml }
 *   GET    /consulta_cte/lote/divergencias  o que impede transmitir cada CT-e marcado { ids }
 *   GET    /consulta_cte/:id           detalhe com as abas do desktop e o que impede excluir
 *   GET    /consulta_cte/:id/xml       XML do CT-e (tipo=carta: o da carta de correção; tipo=cancelamento: o do cancelamento)
 *   DELETE /consulta_cte/:id           exclui o CT-e não transmitido ou rejeitado
 *   GET    /consulta_cte/:id/previa_emissao   pendências do cadastro antes de transmitir (SysNF)
 *   GET    /consulta_cte/:id/contingencia     pendências e situação da SEFAZ da UF e da de contingência (SVC)
 *   POST   /consulta_cte/:id/transmitir       transmite o CT-e pelo SysNF { lote, email, contingencia: { justificativa } } (opcionais)
 *   POST   /consulta_cte/:id/consultar_sefaz  consulta a situação na SEFAZ e atualiza o CT-e
 *   GET    /consulta_cte/:id/dacte            DACTE em PDF
 *   GET    /consulta_cte/:id/cancelamento     o que impede cancelar e os títulos que serão excluídos
 *   POST   /consulta_cte/:id/cancelar         cancela na SEFAZ { justificativa }
 *   GET    /consulta_cte/:id/titulos_substituido   no CT-e de substituição, os títulos em aberto do original
 *   POST   /consulta_cte/:id/titulos_substituido   cancela os títulos do original { titulos: [codigo] } (033.03)
 *   GET    /consulta_cte/:id/carta_correcao   campos que podem ser corrigidos, valor atual e última carta
 *   POST   /consulta_cte/:id/carta_correcao   envia a carta { correcoes: [{ grupo, campo, valor }] }
 *   GET    /consulta_cte/:id/carta_correcao/pdf  carta de correção em PDF
 *   GET    /consulta_cte/:id/email            destinatário sugerido, envio anterior e o que impede enviar
 *   POST   /consulta_cte/:id/email            envia o XML e o DACTE por e-mail { para, mensagem }
 *   POST   /consulta_cte/:id/recuperar_xml    recupera o XML autorizado { arquivo } (arquivo opcional: texto do XML)
 * Permissões do desktop (033 - Faturamento - Consultas): 033.01 para a tela; a exclusão exige 033.04 e 033.09, como o
 * btnExcluir; 033.22 mostra o total de registros; transmitir e consultar na SEFAZ exigem 033.20 (como o desktop) e o DACTE
 * 033.02 (btnImprimir), assim como o PDF da carta. O desktop não confere permissão no cancelamento nem na carta; aqui o
 * cancelamento exige 033.03 (Cancelar (Saída)) e a carta, o e-mail e a
 * recuperação do XML 033.20 (a mesma do e-mail da NF-e). As operações em lote pedem também a
 * 471 - Transmissão de NF em Lote: .01 para abrir, .02 para transmitir e .03 para a relação de divergências. Só os CT-e das empresas liberadas ao usuário.
 */

const { PERMISSOES, NOMES_PERMISSOES, PERMISSOES_LOTE, NOMES_PERMISSOES_LOTE } = servico.tabelas;
const tela = criarTela({
	nome: 'Consulta CTE',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 033 - Faturamento - Consultas',
	permissoes: { acessar: PERMISSOES.consultar, dacte: PERMISSOES.dacte, transmitir: PERMISSOES.transmitir, cancelar: PERMISSOES.cancelar, excluir_saida: PERMISSOES.excluir_saida, excluir_entrada: PERMISSOES.excluir_entrada, totalizar: PERMISSOES.totalizar },
	nomes: NOMES_PERMISSOES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
	acessar: 'consultar os CT-e',
});

/** Permissões do lote (471): true quando já respondeu 403 com o caminho da que falta. */
async function semPermissaoLote(req, res, permissoes, acao) {
	for (const p of permissoes) {
		if (await helper.verificarPermissao(p, req.userId)) continue;
		res.status(403).json({
			message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 471 - Transmissão de NF em Lote &gt; Marcar ${NOMES_PERMISSOES_LOTE[p]} (${p})</small>`,
			permissao: p,
		});
		return true;
	}
	return false;
}

const contexto = async (req) => ({ filiais: await filiais.condicao(req, 'c.LIG_ID_FILIAL'), filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL') });
const podeDe = (u) => ({
	excluir: Boolean(u.pode.excluir_saida && u.pode.excluir_entrada), totalizar: Boolean(u.pode.totalizar),
	transmitir: Boolean(u.pode.transmitir), consultar_sefaz: Boolean(u.pode.transmitir), dacte: Boolean(u.pode.dacte),
	cancelar: Boolean(u.pode.cancelar), carta: Boolean(u.pode.transmitir), email: Boolean(u.pode.transmitir), recuperar_xml: Boolean(u.pode.transmitir),
});

module.exports.opcoes = tela.rota('carregar as opções', {}, async (req, res, usuario) => {
	res.json({ ...(await servico.consulta.opcoes(await contexto(req))), pode: podeDe(usuario) });
});

module.exports.index = tela.rota('consultar os CT-e', {}, async (req, res) => {
	res.json(await servico.consulta.listar(req.query, await contexto(req)));
});

module.exports.detalhe = tela.rota('carregar o CT-e', {}, async (req, res, usuario) => {
	const ctx = await contexto(req);
	const d = await servico.consulta.detalhe(req.params.id, ctx);
	res.json({ ...d, titulos_substituido: await servico.substituido.pendentes(d, ctx), usa_sysnf: await sysnf.cte.usaSysnf(d.empresa), pode: podeDe(usuario) });
});

module.exports.xml = tela.rota('baixar o XML do CT-e', {}, async (req, res) => {
	const ctx = await contexto(req);
	let r;
	if (req.query.tipo === 'cancelamento') {
		const c = await servico.consulta.lerCte(req.params.id, ctx);
		try { r = await sysnf.cteEventos.xmlCancelamento(c.id); } catch (e) { return responderSysnf(res, e); }
	} else r = await servico.consulta.xml(req.params.id, req.query.tipo === 'carta' ? 'carta' : 'cte', ctx);
	return res.set('Content-Type', 'application/xml; charset=utf-8').set('Content-Disposition', `attachment; filename="${r.nome.replace(/[^\w.-]/g, '')}"`).send(r.conteudo);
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

const titulosDoLog = (r) => (r.titulos_excluidos && r.titulos_excluidos.length ? { titulos: r.titulos_excluidos.join(', ') } : {});
const rotulo = (c) => `${c.serie ? `${c.serie}-` : ''}${String(c.numero || c.id).padStart(9, '0')}`;

module.exports.previaEmissao = tela.rota('conferir o CT-e antes de transmitir', { exige: 'transmitir', acao: 'transmitir CT-e' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cte.previa(c.id);
		return res.json(r);
	} catch (e) { return responderSysnf(res, e); }
});

module.exports.previaContingencia = tela.rota('conferir a contingência do CT-e', { exige: 'transmitir', acao: 'transmitir CT-e' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try { return res.json(await sysnf.cte.previaContingencia(c.id)); } catch (e) { return responderSysnf(res, e); }
});

module.exports.transmitir = tela.rota('transmitir o CT-e', { exige: 'transmitir', acao: 'transmitir CT-e' }, async (req, res) => {
	const corpo = req.body || {};
	const lote = corpo.lote === true;
	if (lote && await semPermissaoLote(req, res, [PERMISSOES_LOTE.acessar, PERMISSOES_LOTE.transmitir], 'transmitir CT-e em lote')) return undefined;
	// A contingência é sempre um pedido explícito: valor em outro formato não vira emissão normal em silêncio
	const contingencia = corpo.contingencia === undefined || corpo.contingencia === null || corpo.contingencia === false ? null : { justificativa: String(corpo.contingencia.justificativa ?? '') };
	const titulo = `${lote ? 'TRANSMISSÃO CTE EM LOTE PELO SYSNF' : 'TRANSMISSÃO DE CT-e PELO SYSNF'}${contingencia ? ' EM CONTINGÊNCIA' : ''}`;
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cte.emitir(c.id, contingencia ? { contingencia } : {});
		const justificativa = contingencia ? contingencia.justificativa.replace(/\s+/g, ' ').trim() : '';
		await auditoria.logDesktop(req, '5', `${titulo}: ${rotulo(c)}; AUTORIZADO; Chave: ${r.chave_acesso}; Protocolo: ${r.protocolo || ''}; Ambiente: ${r.ambiente === 'producao' ? 'Produção' : 'Homologação'}${contingencia ? `; ${r.contingencia || 'SVC'}; Justificativa: ${justificativa}` : ''}`);
		await auditoria.registrar(req, {
			tabela: 'cad_cte', entidade: 'CT-e', registroId: c.id, acao: 'A',
			antes: { situacao: c.situacao_nome },
			depois: { situacao: 'Autorizado', chave: r.chave_acesso, protocolo: r.protocolo || '', ...(contingencia ? { contingencia: `${r.contingencia || 'SVC'}: ${justificativa}` } : {}) },
			rotulos: { situacao: 'Situação', chave: 'Chave de acesso', protocolo: 'Protocolo', contingencia: 'Contingência' }, descricao: `CT-e ${rotulo(c)} transmitido${lote ? ' em lote' : ''}${contingencia ? ' em contingência' : ''} e autorizado`,
		});
		// Como o desktop: e-mail ao tomador depois de autorizar, se a empresa usa (a falha não desfaz a autorização) e o lote não desmarcou
		const email = corpo.email === false ? null : await sysnf.cteEmail.enviarAutomatico(c.id);
		if (email && !email.erro) await registrarEmail(req, c, email, 'ENVIO AUTOMÁTICO');
		else if (email) await auditoria.logDesktop(req, '5', `ENVIO AUTOMÁTICO DO E-MAIL DO XML/PDF DO CTE - ${rotulo(c)}; NÃO ENVIADO; ${email.erro.slice(0, 500)}`);
		return res.json({ ...r, email, substituicao: String(c.tipo) === '3' });
	} catch (e) {
		if (e && e.situacao) await auditoria.logDesktop(req, '5', `${titulo}: ${rotulo(c)}; Situação: ${sysnf.cte.SITUACOES[e.situacao] || e.situacao}; ${String(e.message || '').slice(0, 600)}`);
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
				antes: { situacao: c.situacao_nome }, depois: { situacao: sysnf.cte.SITUACOES[r.situacao] || r.situacao, ...titulosDoLog(r) },
				rotulos: { situacao: 'Situação', titulos: 'Títulos excluídos' }, descricao: `CT-e ${rotulo(c)} atualizado pela consulta na SEFAZ`,
			});
		}
		return res.json({ ...r, substituicao: String(c.tipo) === '3' });
	} catch (e) { return responderSysnf(res, e); }
});

// ------------------------------------------------------------------ operações em lote (471)

module.exports.conferirLote = tela.rota('conferir os CT-e marcados', { exige: 'transmitir', acao: 'usar as operações em lote de CT-e' }, async (req, res) => {
	const transmitir = req.query.operacao === 'transmitir';
	const exigidas = transmitir ? [PERMISSOES_LOTE.acessar, PERMISSOES_LOTE.transmitir] : [PERMISSOES_LOTE.acessar];
	if (await semPermissaoLote(req, res, exigidas, transmitir ? 'transmitir CT-e em lote' : 'usar as operações em lote de CT-e')) return undefined;
	return res.json(await servico.lote.conferir(servico.lote.lerIds(req.query.ids), String(req.query.operacao || ''), await contexto(req)));
});

module.exports.divergenciasLote = tela.rota('gerar a relação de divergências', {}, async (req, res) => {
	if (await semPermissaoLote(req, res, [PERMISSOES_LOTE.acessar, PERMISSOES_LOTE.relatorio], 'emitir a relação de divergências dos CT-e')) return undefined;
	return res.json(await servico.lote.divergencias(servico.lote.lerIds(req.query.ids), await contexto(req)));
});

module.exports.dacte = tela.rota('gerar o DACTE', { exige: 'dacte', acao: 'imprimir o DACTE' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cte.dacte(c.id);
		return res.set('Content-Type', r.tipo).set('Content-Disposition', `inline; filename="${r.nome.replace(/[^\w.-]/g, '')}"`).send(r.buffer);
	} catch (e) { return responderSysnf(res, e); }
});

// ------------------------------------------------------------------ SysNF (cancelamento e carta de correção)

module.exports.previaCancelamento = tela.rota('conferir o cancelamento do CT-e', { exige: 'cancelar', acao: 'cancelar CT-e' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try { return res.json(await sysnf.cteEventos.previaCancelamento(c.id)); } catch (e) { return responderSysnf(res, e); }
});

module.exports.cancelar = tela.rota('cancelar o CT-e', { exige: 'cancelar', acao: 'cancelar CT-e' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cteEventos.cancelar(c.id, req.body || {});
		// O texto do desktop, com os dados que ele não gravava
		await auditoria.logDesktop(req, '5', `Cancelamento CTE código: ${c.id}; ${rotulo(c)}; Protocolo: ${r.protocolo || ''}; Justificativa: ${r.justificativa}${r.titulos_excluidos.length ? `; Títulos excluídos: ${r.titulos_excluidos.join(', ')}` : ''}`);
		await auditoria.registrar(req, {
			tabela: 'cad_cte', entidade: 'CT-e', registroId: c.id, acao: 'A',
			antes: { situacao: c.situacao_nome }, depois: { situacao: 'Cancelado', protocolo: r.protocolo || '', justificativa: r.justificativa, ...titulosDoLog(r) },
			rotulos: { situacao: 'Situação', protocolo: 'Protocolo do cancelamento', justificativa: 'Justificativa', titulos: 'Títulos excluídos' }, descricao: `CT-e ${rotulo(c)} cancelado`,
		});
		return res.json(r);
	} catch (e) {
		if (e && e.codigo) await auditoria.logDesktop(req, '5', `CANCELAMENTO DE CT-e PELO SYSNF: ${rotulo(c)}; NÃO CONCLUÍDO; ${String(e.message || '').slice(0, 600)}`);
		return responderSysnf(res, e);
	}
});

// ------------------------------------------------------------------ títulos do CT-e substituído

module.exports.previaTitulosSubstituido = tela.rota('conferir os títulos do CT-e substituído', { exige: 'cancelar', acao: 'cancelar os títulos do CT-e substituído' }, async (req, res) => {
	const ctx = await contexto(req);
	return res.json(await servico.substituido.previa(await servico.consulta.lerCte(req.params.id, ctx), ctx));
});

module.exports.cancelarTitulosSubstituido = tela.rota('cancelar os títulos do CT-e substituído', { exige: 'cancelar', acao: 'cancelar os títulos do CT-e substituído' }, async (req, res) => {
	const ctx = await contexto(req);
	const c = await servico.consulta.lerCte(req.params.id, ctx);
	const { original, ...r } = await servico.substituido.cancelarTitulos(c, (req.body || {}).titulos, ctx);
	if (r.titulos_excluidos.length) {
		const codigos = r.titulos_excluidos.join(', ');
		await auditoria.logDesktop(req, '5', `TÍTULOS DO CT-e SUBSTITUÍDO: ${rotulo(original)}; Substituto: ${rotulo(c)}; Títulos excluídos: ${codigos}`);
		await auditoria.registrar(req, {
			tabela: 'cad_cte', entidade: 'CT-e', registroId: original.id, acao: 'A',
			antes: { titulos: '' }, depois: { titulos: codigos }, rotulos: { titulos: 'Títulos excluídos' }, descricao: `Títulos do CT-e ${rotulo(original)} cancelados: substituído pelo CT-e ${rotulo(c)}`,
		});
	}
	return res.json({ ...r, original: { id: original.id, numero: original.numero, serie: original.serie } });
});

module.exports.previaCarta = tela.rota('carregar a carta de correção', { exige: 'transmitir', acao: 'enviar carta de correção de CT-e' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try { return res.json(await sysnf.cteEventos.previaCarta(c.id)); } catch (e) { return responderSysnf(res, e); }
});

module.exports.enviarCarta = tela.rota('enviar a carta de correção', { exige: 'transmitir', acao: 'enviar carta de correção de CT-e' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cteEventos.enviarCarta(c.id, req.body || {});
		const correcoes = r.correcoes.map((x) => `${x.nome} = ${x.valor}`).join('; ');
		await auditoria.logDesktop(req, '5', `ENVIO DA CARTA DE CORREÇÃO CT-e: ${rotulo(c)}; Sequência: ${r.sequencia}; Protocolo: ${r.protocolo || ''}; ${correcoes}`.slice(0, 1000));
		await auditoria.registrar(req, {
			tabela: 'cad_cte', entidade: 'CT-e', registroId: c.id, acao: 'A',
			antes: {}, depois: { carta: r.sequencia, protocolo: r.protocolo || '', correcoes },
			rotulos: { carta: 'Carta de correção', protocolo: 'Protocolo da carta', correcoes: 'Correções' }, descricao: `Carta de correção ${r.sequencia} do CT-e ${rotulo(c)}`,
		});
		return res.json(r);
	} catch (e) {
		if (e && e.codigo) await auditoria.logDesktop(req, '5', `ENVIO DA CARTA DE CORREÇÃO CT-e: ${rotulo(c)}; NÃO CONCLUÍDO; ${String(e.message || '').slice(0, 600)}`);
		return responderSysnf(res, e);
	}
});

module.exports.pdfCarta = tela.rota('gerar a carta de correção', { exige: 'dacte', acao: 'imprimir a carta de correção' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cteEventos.pdfCarta(c.id);
		return res.set('Content-Type', r.tipo).set('Content-Disposition', `inline; filename="${r.nome.replace(/[^\w.-]/g, '')}"`).send(r.buffer);
	} catch (e) { return responderSysnf(res, e); }
});

// ------------------------------------------------------------------ e-mail e recuperação do XML

/** Log do envio com o texto do desktop e o histórico do CT-e. */
async function registrarEmail(req, c, r, modo) {
	await auditoria.logDesktop(req, '5', `${modo} DO E-MAIL DO XML/PDF DO CTE - ${rotulo(c)}; Para: ${r.enviado_para.join(', ')}`);
	await auditoria.registrar(req, {
		tabela: 'cad_cte', entidade: 'CT-e', registroId: c.id, acao: 'A',
		antes: { envio: c.envio_email || '', destinatarios: '' }, depois: { envio: r.data_envio, destinatarios: r.enviado_para.join(', ') },
		rotulos: { envio: 'E-mail enviado em', destinatarios: 'Destinatários do e-mail' }, descricao: `CT-e ${rotulo(c)} enviado por e-mail`,
	});
}

module.exports.previaEmail = tela.rota('conferir o envio do CT-e por e-mail', { exige: 'transmitir', acao: 'enviar CT-e por e-mail' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try { return res.json(await sysnf.cteEmail.previa(c.id)); } catch (e) { return responderSysnf(res, e); }
});

module.exports.enviarEmail = tela.rota('enviar o CT-e por e-mail', { exige: 'transmitir', acao: 'enviar CT-e por e-mail' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cteEmail.enviar(c.id, req.body || {});
		await registrarEmail(req, c, r, 'ENVIO');
		return res.json(r);
	} catch (e) { return responderSysnf(res, e); }
});

const ORIGENS_XML = { arquivo: 'arquivo anexado', sysnf: 'SysNF', sefaz: 'protocolo da SEFAZ' };

module.exports.recuperarXml = tela.rota('recuperar o XML do CT-e', { exige: 'transmitir', acao: 'recuperar o XML de CT-e' }, async (req, res) => {
	const c = await servico.consulta.lerCte(req.params.id, await contexto(req));
	try {
		const r = await sysnf.cteXml.recuperar(c.id, req.body || {});
		if (r.gravado) {
			await auditoria.logDesktop(req, '5', `RECUPERAÇÃO DO XML DO CT-e: ${rotulo(c)}; Origem: ${ORIGENS_XML[r.origem]}`);
			await auditoria.registrar(req, {
				tabela: 'cad_cte', entidade: 'CT-e', registroId: c.id, acao: 'A',
				antes: { xml: 'Sem o XML autorizado' }, depois: { xml: `Recuperado (${ORIGENS_XML[r.origem]})` }, rotulos: { xml: 'XML' }, descricao: `XML do CT-e ${rotulo(c)} recuperado`,
			});
		}
		return res.json(r);
	} catch (e) { return responderSysnf(res, e); }
});
