const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const dfe = require('../../services/fiscal/dfe');
const { ErroSefaz } = require('../../services/fiscal/dfe/cliente');
const recebido = require('../../services/compra/documento_recebido');

/*
 * Vendas > Documentos fiscais recebidos (MD-e e Distribuição DF-e de NF-e e CT-e): só a parte HTTP (permissão, leitura
 * da requisição, auditoria e resposta). Regras em services/fiscal/dfe. Rotas /dfe (routes/fiscal/dfe.js).
 *
 * Permissão 1043 - Documentos fiscais recebidos (MD-e): .01 Consultar, .02 Buscar na SEFAZ, .03 Manifestar,
 * .04 Lançar entrada (com a 032.01, da nota de entrada; services/compra/documento_recebido), .05 Relatórios, .06 Certificado e configuração. Para consultar valem também as do
 * desktop (decisão 11): 033.20 (Nota Fiscal Eletrônica) dá acesso às NF-e e 485.01 (Manifesto do Destinatário CTe) aos CT-e.
 */

// Mesmo caminho da tela (aviso_permissao/permissoes_grupos do SAX Web)
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 1043 - Documentos fiscais recebidos (MD-e)';
const FUNCOES = {
	'1043.01': ['Consultar', 'consultar os documentos fiscais recebidos'],
	'1043.02': ['Buscar na SEFAZ', 'buscar os documentos fiscais recebidos na SEFAZ'],
	'1043.03': ['Manifestar', 'manifestar os documentos fiscais recebidos'],
	'1043.04': ['Lançar entrada', 'lançar a entrada a partir dos documentos fiscais recebidos'],
	'1043.05': ['Relatórios', 'exportar os documentos fiscais recebidos'],
	'1043.06': ['Certificado e configuração', 'configurar o certificado digital e os documentos fiscais recebidos'],
};
const ROTULOS_CONFIG = {
	processado_por: 'Quem processa', ambiente: 'Ambiente', agendado: 'Busca automática', consultar_cte: 'Buscar CT-e',
	prazos_reduzidos: 'Obrigada à manifestação (prazos reduzidos)', prazo_conclusiva_dias: 'Prazo da manifestação conclusiva (dias)',
	certificado: 'Certificado digital',
};

function negar(res, codigo) {
	const [funcao, acao] = FUNCOES[codigo];
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

async function permitido(req, res, codigo) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	return negar(res, codigo);
}

/** Tipos que o usuário pode consultar: 1043.01 → os dois; 033.20 → NF-e; 485.01 → CT-e. [] = nenhum. */
async function tiposPermitidos(req) {
	if (await helper.verificarPermissao('1043.01', req.userId)) return ['NFE', 'CTE'];
	const tipos = [];
	if (await helper.verificarPermissao('033.20', req.userId)) tipos.push('NFE');
	if (await helper.verificarPermissao('485.01', req.userId)) tipos.push('CTE');
	return tipos;
}

async function podeConsultar(req, res) {
	const tipos = await tiposPermitidos(req);
	if (!tipos.length) return negar(res, '1043.01');
	req.tiposDfe = tipos;
	return true;
}

/** Filtro de tipo respeitando as permissões (o usuário só com 033.20 vê só NF-e). */
function comTipos(req, q) {
	const tipos = req.tiposDfe || ['NFE', 'CTE'];
	if (tipos.length === 2) return q;
	if (q.tipo && !tipos.includes(q.tipo)) return { ...q, tipo: tipos[0], _semResultado: true };
	return { ...q, tipo: tipos[0] };
}

function responderErro(res, erro, contexto) {
	const status = erro && erro.status;
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (erro instanceof ErroSefaz) return res.status(502).json({ message: `Não foi possível ${contexto}: ${erro.message}.`, erros: [erro.message] });
	if (status && status >= 400 && status < 600) {
		return res.status(status).json({ message: erro.message, erros: erro.erros || [erro.message], ...(erro.ate ? { ate: erro.ate } : {}), ...(erro.precisaCiencia ? { precisa_ciencia: true } : {}) });
	}
	console.error(`Documentos fiscais recebidos: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const filialDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

async function empresaLiberada(req, res, filial) {
	if (await filiais.liberada(req, filial)) return true;
	res.status(404).json({ message: 'Empresa não encontrada (ou não liberada para você).' });
	return false;
}

// ------------------------------------------------------------------------------------------------------ documentos

module.exports.filtros = async function (req, res) {
	try {
		const opcoes = dfe.catalogo.opcoes();
		const campos = catalogoPublico(dfe.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos, atalhos: dfe.catalogo.ATALHOS });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.index = async function (req, res) {
	if (!await podeConsultar(req, res)) return;
	try {
		const q = comTipos(req, req.query);
		if (q._semResultado) return res.json({ total: 0, total_valor: 0, data: [] });
		const catalogo = dfe.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await dfe.consulta.listar(req, q, { extras: pedidas.filter((c) => catalogo[c].sql) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os documentos fiscais recebidos');
	}
};

/** Empresas liberadas com a situação de cada uma (filtro da tela, "Buscar agora" e prazos). */
module.exports.empresas = async function (req, res) {
	if (!await podeConsultar(req, res)) return;
	try {
		const lista = await dfe.configuracao.listar(await filiais.permitidas(req));
		const agora = new Date();
		res.json({
			tipos: req.tiposDfe,
			empresas: lista.map((c) => {
				const t = dfe.configuracao.paraTela(c, agora);
				const nfe = dfe.regras.podeConsultar(c.nfe, agora);
				const cte = dfe.regras.podeConsultar(c.cte, agora);
				return {
					filial: t.filial, nome: t.nome, cnpj: t.cnpj, processado_por: t.processado_por, ambiente: t.ambiente, ambiente_rotulo: t.ambiente_rotulo,
					agendado: t.agendado, consultar_cte: t.consultar_cte, qive_ativa: t.qive_ativa, motivos_desktop: t.motivos_desktop,
					certificado: t.certificado ? { titular: t.certificado.titular, validade: t.certificado.validade, dias_para_vencer: t.certificado.dias_para_vencer, vencido: t.certificado.vencido } : null,
					nfe: { ...t.nfe, pode_buscar: nfe.pode, buscar_a_partir_de: dfe.configuracao.paraBanco(nfe.ate), motivo: nfe.motivo },
					cte: { ...t.cte, pode_buscar: cte.pode, buscar_a_partir_de: dfe.configuracao.paraBanco(cte.ate), motivo: cte.motivo },
				};
			}),
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar as empresas');
	}
};

module.exports.read = async function (req, res) {
	if (!await podeConsultar(req, res)) return;
	try {
		const d = await dfe.consulta.detalhe(req, Number(req.params.id));
		if (!req.tiposDfe.includes(d.tipo)) return res.status(404).json({ message: 'Documento não encontrado.' });
		res.json(d);
	} catch (erro) {
		responderErro(res, erro, 'carregar o documento');
	}
};

module.exports.xml = async function (req, res) {
	if (!await podeConsultar(req, res)) return;
	try {
		const r = await dfe.consulta.xmlParaBaixar(req, Number(req.params.id));
		if (!req.tiposDfe.includes(r.tipo)) return res.status(404).json({ message: 'Documento não encontrado.' });
		const nome = `${r.chave}-${r.tipo === 'CTE' ? 'cte' : 'nfe'}${r.completo ? '' : '-resumo'}.xml`;
		res.set('Content-Type', 'application/xml; charset=utf-8').set('Content-Disposition', `attachment; filename="${nome}"`).set('X-Xml-Completo', r.completo ? 'S' : 'N').send(r.xml);
	} catch (erro) {
		responderErro(res, erro, 'baixar o XML');
	}
};

module.exports.danfe = async function (req, res) {
	if (!await podeConsultar(req, res)) return;
	try {
		const r = await dfe.consulta.danfe(req, Number(req.params.id));
		res.set('Content-Type', 'application/pdf').set('Content-Disposition', `inline; filename="danfe-${r.chave}.pdf"`).send(r.pdf);
	} catch (erro) {
		responderErro(res, erro, 'gerar o DANFE');
	}
};

const LOG_DOC = { tabela: 'nfe_destinadas', entidade: 'Documento fiscal recebido', rotulos: { manifestacao: 'Manifestação', justificativa: 'Justificativa', protocolo: 'Protocolo', xml_completo: 'XML completo' } };

async function auditarManifestacao(req, docs, r) {
	for (const x of r.resultados.filter((y) => y.ok)) {
		const d = docs.find((y) => y.id === x.id);
		await auditoria.registrar(req, {
			...LOG_DOC, registroId: x.id, acao: 'A', descricao: `${d.tipo === 'CTE' ? 'CT-e' : 'NF-e'} ${d.numero} de ${d.emitente}`,
			antes: { manifestacao: d.manifesto_rotulo }, depois: { manifestacao: r.rotulo, justificativa: r.justificativa || '', protocolo: x.protocolo || '' },
		});
	}
}

/** POST /dfe/documentos/manifestar { ids: [], evento: 'ciencia'|'confirmacao'|'desconhecimento'|'nao_realizada'|'desacordo', justificativa } */
module.exports.manifestar = async function (req, res) {
	if (!await podeConsultar(req, res)) return;
	if (!await permitido(req, res, '1043.03')) return;
	try {
		const corpo = req.body || {};
		const ev = dfe.constantes.EVENTO_POR_CHAVE[corpo.evento];
		if (!ev) return res.status(422).json({ message: 'Escolha a manifestação.', erros: ['Escolha a manifestação.'] });
		const docs = (await dfe.consulta.lerDocumentos(req, corpo.ids || [])).filter((d) => req.tiposDfe.includes(d.tipo));
		if (!docs.length) return res.status(404).json({ message: 'Nenhum documento encontrado para manifestar.' });
		const empresas = [...new Set(docs.map((d) => d.empresa))];
		if (empresas.length > 1) return res.status(422).json({ message: 'Selecione documentos de uma empresa só por vez (cada empresa usa o próprio certificado).' });
		const c = await dfe.configuracao.ler(empresas[0]);
		const r = await dfe.manifestacao.manifestar(c, docs, ev, corpo.justificativa, { usuario: req.userId });
		await auditarManifestacao(req, docs, r);
		res.json({ ...r, message: `${r.registrados} de ${r.resultados.length} documento(s) com "${r.rotulo}" registrada na SEFAZ.` });
	} catch (erro) {
		responderErro(res, erro, 'manifestar');
	}
};

/** POST /dfe/documentos/:id/xml_completo { ciencia: true } — baixa o XML completo (com a ciência antes, se o usuário pediu). */
module.exports.xmlCompleto = async function (req, res) {
	if (!await podeConsultar(req, res)) return;
	try {
		const [d] = await dfe.consulta.lerDocumentos(req, [Number(req.params.id)]);
		if (!d || !req.tiposDfe.includes(d.tipo)) return res.status(404).json({ message: 'Documento não encontrado.' });
		const c = await dfe.configuracao.ler(d.empresa);
		let ciencia = null;
		// Sem manifestação e com a ciência vencida (10 dias): a SEFAZ recusa a ciência (596); o XML só sai depois de uma conclusiva
		if (d.tipo === 'NFE' && Number(d.situacao_manifesto) === 0 && !d.xml_completo && d.prazos && d.prazos.ciencia_vencida) {
			const motivo = dfe.regras.motivoPrazo(d, 210210) || 'O prazo da ciência da operação (10 dias da autorização) venceu: registre a confirmação da operação para baixar o XML completo.';
			return res.status(409).json({ message: motivo, erros: [motivo], precisa_ciencia: true, ciencia_vencida: true });
		}
		if (d.tipo === 'NFE' && Number(d.situacao_manifesto) === 0 && (req.body || {}).ciencia === true) {
			if (!await permitido(req, res, '1043.03')) return;
			ciencia = await dfe.manifestacao.manifestar(c, [d], 210210, '', { usuario: req.userId, origem: 'xml' });
			await auditarManifestacao(req, [d], ciencia);
			if (!ciencia.registrados) return res.status(409).json({ message: `A ciência da operação não foi registrada: ${ciencia.resultados[0].mensagem}`, ciencia });
			d.situacao_manifesto = 2;
		}
		const r = await dfe.distribuicao.xmlCompleto(c, d, { usuario: req.userId });
		if (r.baixado) await auditoria.registrar(req, { ...LOG_DOC, registroId: d.id, acao: 'A', descricao: `NF-e ${d.numero} de ${d.emitente}`, antes: { xml_completo: 'Não' }, depois: { xml_completo: 'Sim' } });
		res.json({ ok: true, baixado: r.baixado, ciencia, message: r.baixado ? 'XML completo baixado da SEFAZ.' : 'O XML completo já estava gravado.' });
	} catch (erro) {
		responderErro(res, erro, 'baixar o XML completo');
	}
};

// ------------------------------------------------------------------------------------------------ lançar a entrada

const CAMINHO_ENTRADA = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 032 - Entradas &gt; Marcar Acessar (032.01)';

/** Lançar pede a 1043.04 e a da nota de entrada (032.01), além da consulta do tipo do documento. */
async function podeLancar(req, res, tipo) {
	if (!await podeConsultar(req, res)) return false;
	if (!await permitido(req, res, '1043.04')) return false;
	if (!await helper.verificarPermissao('032.01', req.userId)) {
		res.status(403).json({ message: `Você não tem permissão para lançar notas de entrada.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_ENTRADA}</small>`, permissao: '032.01' });
		return false;
	}
	if (!req.tiposDfe.includes(tipo)) {
		res.status(404).json({ message: 'Documento não encontrado.' });
		return false;
	}
	return true;
}

/** GET /dfe/documentos/:id/entrada — XML da NF-e para a tela da nota de entrada. */
module.exports.entrada = async function (req, res) {
	try {
		if (!await podeLancar(req, res, 'NFE')) return;
		res.json(await recebido.entradaDaNfe(req, Number(req.params.id)));
	} catch (erro) {
		responderErro(res, erro, 'abrir a NF-e para o lançamento');
	}
};

/** POST /dfe/documentos/cte/conferir { ids, dados } — o que será lançado, sem gravar. */
module.exports.conferirCte = async function (req, res) {
	try {
		if (!await podeLancar(req, res, 'CTE')) return;
		res.json(await recebido.cte.conferir(req, req.body || {}));
	} catch (erro) {
		responderErro(res, erro, 'conferir os CT-e');
	}
};

const LOG_FRETE = {
	tabela: 'cad_nf', entidade: 'Faturamento',
	rotulos: { filial: 'Empresa', numero_nf: 'Número', codigo_cli_for: 'Código do cliente/fornecedor', cfop: 'CFOP', total_nf: 'Total da nota', parcelas: 'Parcelas', origem: 'Origem' },
};

/** POST /dfe/documentos/cte/lancar { ids, dados, confirmados } — grava cada CT-e como nota de frete. */
module.exports.lancarCte = async function (req, res) {
	try {
		if (!await podeLancar(req, res, 'CTE')) return;
		const r = await recebido.cte.lancar(req, req.body || {});
		for (const x of r.resultados.filter((y) => y.ok)) {
			await auditoria.registrar(req, {
				...LOG_FRETE, registroId: x.nota, acao: 'I', descricao: `nº ${x.numero}`,
				depois: { filial: r.empresa, numero_nf: x.numero, codigo_cli_for: x.fornecedor.codigo, cfop: x.cfop, total_nf: x.valor, parcelas: x.titulo ? '1 parcela(s)' : '', origem: 'CT-e de Documentos recebidos' },
			});
			if (x.titulo) {
				await auditoria.registrar(req, {
					tabela: 'ct_pagar', entidade: 'Conta a pagar', registroId: x.titulo.codigo, acao: 'I', rotulos: { documento: 'Documento', valor: 'Valor', vencimento: 'Vencimento', fornecedor: 'Fornecedor' },
					depois: { documento: x.titulo.documento, valor: x.titulo.valor, vencimento: x.titulo.vencimento, fornecedor: x.titulo.fornecedor }, descricao: `doc. ${x.titulo.documento}`,
				});
			}
			await auditoria.registrar(req, {
				...LOG_DOC, rotulos: { nota: 'Nota lançada' }, registroId: x.id, acao: 'A', descricao: `CT-e ${x.numero} de ${x.emitente}`, antes: { nota: '' }, depois: { nota: x.nota },
			});
		}
		res.json({ ...r, message: `${r.lancados} de ${r.resultados.length} CT-e lançado(s).` });
	} catch (erro) {
		responderErro(res, erro, 'lançar os CT-e');
	}
};

// --------------------------------------------------------------------------------------- empresas e configuração

/** POST /dfe/empresas/:filial/buscar { tipo: 'NFE'|'CTE'|'' } — "Buscar agora" (fora da janela de espera). */
module.exports.buscar = async function (req, res) {
	if (!await permitido(req, res, '1043.02')) return;
	const filial = filialDe(req.params.filial);
	if (!await empresaLiberada(req, res, filial)) return;
	try {
		const c = await dfe.configuracao.ler(filial);
		const pedido = String((req.body || {}).tipo || '').toUpperCase();
		const tipos = pedido === 'NFE' || pedido === 'CTE' ? [pedido] : (c && c.consultarCte ? ['NFE', 'CTE'] : ['NFE']);
		const resultados = [];
		for (const tipo of tipos) {
			const atual = await dfe.configuracao.ler(filial);
			try {
				resultados.push(await dfe.distribuicao.consultar(atual, tipo, { origem: 'buscar', usuario: req.userId }));
			} catch (e) {
				if (tipos.length === 1 || !e.status || e.status >= 500) throw e;
				resultados.push({ tipo, erro: e.message, ate: e.ate || null, status: e.status });
			}
		}
		if (resultados.every((r) => r.erro)) {
			const ate = resultados.map((r) => r.ate).filter(Boolean).sort()[0] || null;
			return res.status(resultados[0].status || 409).json({ message: resultados[0].erro, erros: resultados.map((r) => `${r.tipo === 'CTE' ? 'CT-e' : 'NF-e'}: ${r.erro}`), ate, resultados });
		}
		const novos = resultados.reduce((s, r) => s + (r.novos || 0), 0);
		res.json({ resultados, message: novos ? `${novos} documento(s) novo(s) recebido(s) da SEFAZ.` : 'Nenhum documento novo na SEFAZ.' });
	} catch (erro) {
		responderErro(res, erro, 'buscar na SEFAZ');
	}
};

module.exports.configuracoes = async function (req, res) {
	if (!await permitido(req, res, '1043.06')) return;
	try {
		const lista = await dfe.configuracao.listar(await filiais.permitidas(req));
		res.json({ empresas: lista.map((c) => dfe.configuracao.paraTela(c)), cifra: require('../../services/fiscal/dfe/cofre').disponivel(), liberado: process.env.DFE_LIBERADO === 'S', agendado: dfe.cron.ligado() });
	} catch (erro) {
		responderErro(res, erro, 'carregar a configuração');
	}
};

module.exports.configuracao = async function (req, res) {
	if (!await permitido(req, res, '1043.06')) return;
	const filial = filialDe(req.params.filial);
	if (!await empresaLiberada(req, res, filial)) return;
	try {
		const c = await dfe.configuracao.ler(filial);
		if (!c) return res.status(404).json({ message: 'Empresa não encontrada.' });
		res.json({ ...dfe.configuracao.paraTela(c), historico_id: filial });
	} catch (erro) {
		responderErro(res, erro, 'carregar a configuração');
	}
};

const paraLog = (t) => (t ? {
	processado_por: t.processado_por === 'WEB' ? 'MaestriaTech' : 'MaestriaTech desktop', ambiente: t.ambiente_rotulo, agendado: t.agendado ? 'S' : 'N', consultar_cte: t.consultar_cte ? 'S' : 'N',
	prazos_reduzidos: t.prazos_reduzidos ? 'S' : 'N', prazo_conclusiva_dias: t.prazo_conclusiva_dias || '',
	certificado: t.certificado ? `${t.certificado.titular} (${t.certificado.cnpj}), válido até ${String(t.certificado.validade || '').slice(0, 10).split('-').reverse().join('/')}` : '',
} : null);
const LOG_CONFIG = { tabela: 'dfe_configuracao', entidade: 'Configuração dos documentos fiscais recebidos', rotulos: ROTULOS_CONFIG };

module.exports.gravarConfiguracao = async function (req, res) {
	if (!await permitido(req, res, '1043.06')) return;
	const filial = filialDe(req.params.filial);
	if (!await empresaLiberada(req, res, filial)) return;
	try {
		const { antes, depois } = await dfe.configuracao.gravar(filial, req.body || {}, req.userId);
		await auditoria.registrar(req, { ...LOG_CONFIG, registroId: filial, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `empresa ${filial} - ${depois.nome}` });
		res.json({ ...depois, message: 'Configuração gravada.' });
	} catch (erro) {
		responderErro(res, erro, 'gravar a configuração');
	}
};

/** POST /dfe/empresas/:filial/certificado { arquivo (base64 do .pfx), senha } — a senha nunca volta e não vai para o log. */
module.exports.enviarCertificado = async function (req, res) {
	if (!await permitido(req, res, '1043.06')) return;
	const filial = filialDe(req.params.filial);
	if (!await empresaLiberada(req, res, filial)) return;
	try {
		const corpo = req.body || {};
		const arquivo = String(corpo.arquivo || '').replace(/^data:[^,]*,/, '');
		if (!arquivo) return res.status(422).json({ message: 'Envie o arquivo do certificado (.pfx ou .p12).', erros: ['Envie o arquivo do certificado (.pfx ou .p12).'] });
		const pfx = Buffer.from(arquivo, 'base64');
		if (pfx.length > 200 * 1024) return res.status(422).json({ message: 'O arquivo é grande demais para um certificado A1 (até 200 KB).' });
		const { antes, depois } = await dfe.configuracao.gravarCertificado(filial, pfx, String(corpo.senha ?? ''), req.userId);
		await auditoria.registrar(req, { ...LOG_CONFIG, registroId: filial, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `empresa ${filial} - ${depois.nome}` });
		res.json({ ...depois, message: 'Certificado digital gravado.' });
	} catch (erro) {
		responderErro(res, erro, 'gravar o certificado');
	}
};

module.exports.removerCertificado = async function (req, res) {
	if (!await permitido(req, res, '1043.06')) return;
	const filial = filialDe(req.params.filial);
	if (!await empresaLiberada(req, res, filial)) return;
	try {
		const { antes, depois } = await dfe.configuracao.removerCertificado(filial, req.userId);
		await auditoria.registrar(req, { ...LOG_CONFIG, registroId: filial, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `empresa ${filial} - ${depois.nome}` });
		res.json({ ...depois, message: 'Certificado removido.' });
	} catch (erro) {
		responderErro(res, erro, 'remover o certificado');
	}
};

/** POST /dfe/empresas/:filial/testar — abre o certificado e faz a conexão TLS mútua com os serviços (pede só o WSDL, sem consulta). */
module.exports.testar = async function (req, res) {
	if (!await permitido(req, res, '1043.06')) return;
	const filial = filialDe(req.params.filial);
	if (!await empresaLiberada(req, res, filial)) return;
	try {
		const c = await dfe.configuracao.ler(filial);
		if (!c) return res.status(404).json({ message: 'Empresa não encontrada.' });
		res.json(await require('../../services/fiscal/dfe/conexao').testar(c, { usuario: req.userId }));
	} catch (erro) {
		responderErro(res, erro, 'testar a conexão');
	}
};

module.exports.log = async function (req, res) {
	if (!await permitido(req, res, '1043.06')) return;
	const filial = filialDe(req.params.filial);
	if (!await empresaLiberada(req, res, filial)) return;
	try {
		res.json({ dados: await require('../../services/fiscal/dfe/log').ultimas(filial, req.query.limite) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o log');
	}
};

module.exports._interno = { tiposPermitidos, comTipos, paraLog };
