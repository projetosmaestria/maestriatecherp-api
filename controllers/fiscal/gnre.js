const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const acoes = require('../financeiro/faturamento_acoes');
const guia = require('../../services/fiscal/gnre/guia');
const parametros = require('../../services/fiscal/gnre/parametros');
const transmissao = require('../../services/fiscal/gnre/transmissao');
const lote = require('../../services/fiscal/gnre/lote');
const { AUXILIARES, IMPOSTOS, PERIODOS } = require('../../services/fiscal/gnre/regras');

/*
 * Guia GNRE do faturamento e parâmetros da GNRE da empresa (permissão, empresa liberada, auditoria e resposta).
 * Regras em services/fiscal/gnre. Decisões em docs/gnre/01_levantamento.md.
 *   GET  /faturamentos/:id/gnre          033.34, .37, .38, .39 ou .40   guias da nota e a proposta de geração
 *   POST /faturamentos/:id/gnre          033.34             gera a conta a pagar e a guia
 *   PUT  /faturamentos/:id/gnre/:guia    033.40             altera os dados da guia não autorizada
 *   POST /faturamentos/:id/gnre/:guia/transmitir   033.37   envia ao Portal GNRE
 *   POST /faturamentos/:id/gnre/:guia/consultar    033.39   busca o resultado e grava a situação
 *   GET  /faturamentos/:id/gnre/:guia/pdf          033.38   PDF devolvido pelo portal
 *   GET  /gnre/lote                      710.01             confere as guias das notas marcadas (?notas=) ou filtradas
 *   GET  /gnre/lote/divergencias         710.02             as guias que não podem ser enviadas ou foram rejeitadas
 *   POST /gnre/lote/:id/:guia/transmitir 710.01             completa com o padrão da UF e envia uma guia do lote
 *   POST /gnre/lote/:id/:guia/consultar  710.01             resultado de uma guia do lote
 *   GET  /gnre/oferta                    033.34             notas recém-faturadas que devem gerar a guia
 *   GET  /gnre/parametros/:filial        315.03             ambiente, último lote e padrões por UF
 *   PUT  /gnre/parametros/:filial        315.03
 */

const RAIZ = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const FATURAMENTO = `${RAIZ} &gt; Faturamento &gt; 033 - Gerenciador de faturamentos`;
// No catálogo, a 710 (Transmissão de GNRe em Lote) aparece no menu do Contábil com o nome "Lote de Lançamentos"
const LOTE = `${RAIZ.replace('Aba Venda e Faturamento', 'Aba Contábil')} &gt; Contábil &gt; 710 - Lote de Lançamentos`;
const PERM = {
	gerar: { codigo: '033.34', acao: 'gerar a guia GNRE', caminho: `${FATURAMENTO} &gt; Marcar Gerar GNRE (033.34)` },
	transmitir: { codigo: '033.37', acao: 'transmitir a guia GNRE', caminho: `${FATURAMENTO} &gt; Marcar Transmitir GNRE (033.37)` },
	imprimir: { codigo: '033.38', acao: 'imprimir a guia GNRE', caminho: `${FATURAMENTO} &gt; Marcar Imprimir GNRE (033.38)` },
	consultar: { codigo: '033.39', acao: 'consultar a situação da guia GNRE', caminho: `${FATURAMENTO} &gt; Marcar Transmitir NFCom (033.39)` },
	alterar: { codigo: '033.40', acao: 'alterar os dados da guia GNRE', caminho: `${FATURAMENTO} &gt; Marcar Cancelar NFCom (033.40)` },
	lote: { codigo: '710.01', acao: 'transmitir a guia GNRE em lote', caminho: `${LOTE} &gt; Marcar Transmitir (710.01)` },
	divergencias: { codigo: '710.02', acao: 'emitir a relação de divergências da GNRE', caminho: `${LOTE} &gt; Marcar Relatórios (710.02)` },
	parametros: { codigo: '315.03', acao: 'alterar os parâmetros das empresas', caminho: `${RAIZ} &gt; Supervisor &gt; 315 - Cadastro/parâmetros de empresas &gt; Marcar Alterar (315.03)` },
};
// 033.39 e 033.40: o catálogo do desktop chama as funções de "Transmitir NFCom" e "Cancelar NFCom", mas são elas que o
// desktop confere em "Consultar situação" e "Alterar dados" da GNRE (ConsNF.pas). O aviso usa o nome do catálogo, que é o que o supervisor encontra.
const pode = (req, p) => helper.verificarPermissao(p.codigo, req.userId);
const negar = (res, p) => res.status(403).json({ message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>` });

function responderErro(res, contexto, erro, orientacao = 'Nada foi gravado.') {
	if (erro instanceof guia.ErroGnre) return res.status(erro.status).json({ message: erro.message, erros: erro.erros, ...erro.extra });
	console.error(`Erro em ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}. ${orientacao}` });
}

/** Código da nota visível ao usuário (empresa liberada, 033.17...) ou null, já com o 404. */
async function notaVisivel(req, res) {
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	if (codigo && await acoes.visivel(req, codigo)) return codigo;
	res.status(404).json({ message: 'Faturamento não encontrado.' });
	return null;
}

const ROTULOS = {
	tipo_imposto: 'Imposto', receita: 'Receita GNRE', documento: 'Documento GNRE', produto: 'Produto GNRE', detalhamento: 'Detalhamento GNRE', transmitir_ie: 'Transmitir a inscrição estadual',
	periodo: 'Período da apuração', referencia: 'Referência', data_despacho: 'Data do despacho aduaneiro', valor: 'Valor', vencimento: 'Vencimento', conta_pagar: 'Conta a pagar',
};
const paraLog = (g) => g && {
	tipo_imposto: IMPOSTOS[g.tipo_imposto] || g.tipo_imposto, ...Object.fromEntries(Object.keys(AUXILIARES).map((k) => [k, g[k]])), transmitir_ie: g.transmitir_ie === 'S' ? 'Sim' : 'Não',
	periodo: PERIODOS[g.periodo] || g.periodo, referencia: g.mes_referencia ? `${String(g.mes_referencia).padStart(2, '0')}/${g.ano_referencia}` : '', data_despacho: g.data_despacho,
	valor: g.valor, vencimento: g.vencimento, conta_pagar: g.conta_pagar,
};

module.exports.abrir = async function (req, res) {
	try {
		const permissoes = {};
		for (const p of ['gerar', 'alterar', 'transmitir', 'consultar', 'imprimir']) permissoes[p] = await pode(req, PERM[p]);
		if (!Object.values(permissoes).some(Boolean)) return negar(res, PERM.gerar);
		const codigo = await notaVisivel(req, res);
		if (!codigo) return;
		res.json({ ...(await guia.abrir(codigo)), permissoes });
	} catch (erro) { responderErro(res, 'abrir a guia GNRE', erro); }
};

module.exports.gerar = async function (req, res) {
	try {
		if (!(await pode(req, PERM.gerar))) return negar(res, PERM.gerar);
		const codigo = await notaVisivel(req, res);
		if (!codigo) return;
		const { guia: g, titulo } = await guia.gerar(codigo, req.body || {}, { req });
		await auditoria.registrar(req, { tabela: 'gnre', entidade: 'Guia GNRE', registroId: g.id, acao: 'I', depois: paraLog(g), rotulos: ROTULOS, descricao: `faturamento ${titulo.nota}` });
		await auditoria.registrar(req, {
			tabela: 'ct_pagar', entidade: 'Conta a pagar', registroId: titulo.codigo, acao: 'I',
			rotulos: { documento: 'Documento', fornecedor: 'Fornecedor', valor: 'Valor', vencimento: 'Vencimento', plano: 'Plano financeiro', centro: 'Centro de custo', tipo_pagamento: 'Tipo de pagamento', competencia: 'Competência' },
			depois: { documento: titulo.documento, fornecedor: titulo.fornecedor, valor: titulo.valor, vencimento: titulo.vencimento, plano: titulo.centro_custo, centro: titulo.depart, tipo_pagamento: titulo.tipo_pagamento, competencia: titulo.competencia },
			descricao: `guia GNRE do faturamento ${titulo.nota}`,
		});
		res.status(201).json({ message: 'Guia GNRE e conta a pagar geradas.', guia: g, conta_pagar: titulo.codigo });
	} catch (erro) { responderErro(res, 'gerar a guia GNRE', erro); }
};

module.exports.alterar = async function (req, res) {
	try {
		if (!(await pode(req, PERM.alterar))) return negar(res, PERM.alterar);
		const codigo = await notaVisivel(req, res);
		if (!codigo) return;
		const { antes, depois } = await guia.alterar(codigo, Number(req.params.guia) || 0, req.body || {});
		await auditoria.registrar(req, { tabela: 'gnre', entidade: 'Guia GNRE', registroId: depois.id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), rotulos: ROTULOS, descricao: `conta a pagar ${depois.documento_pagar || depois.conta_pagar || ''}` });
		res.json({ message: 'Dados da guia GNRE alterados.', guia: depois });
	} catch (erro) { responderErro(res, 'alterar a guia GNRE', erro); }
};

const ROTULOS_ENVIO = { situacao: 'Situação', retorno: 'Retorno do portal', recibo: 'Recibo', lote: 'Número do lote' };
const envioParaLog = (g) => ({ situacao: g.situacao_nome, retorno: [g.codigo_retorno, g.descricao_retorno].filter(Boolean).join(' - '), recibo: g.recibo || '', lote: g.lote || '' });
const auditarEnvio = (req, antes, depois, descricao) => auditoria.registrar(req, { tabela: 'gnre', entidade: 'Guia GNRE', registroId: depois.id, acao: 'A', antes: envioParaLog(antes), depois: envioParaLog(depois), rotulos: ROTULOS_ENVIO, descricao });

/** Envio de uma guia, pela nota ou pelo lote. `enviar(nota, guia)` devolve o resultado de transmissao.transmitir. */
async function transmitirGuia(req, res, permissao, enviar) {
	try {
		if (!(await pode(req, permissao))) return negar(res, permissao);
		const codigo = await notaVisivel(req, res);
		if (!codigo) return;
		const r = await enviar(codigo, Number(req.params.guia) || 0);
		await auditarEnvio(req, r.antes, r.guia, 'transmissão ao Portal GNRE');
		res.json({ message: r.mensagem, aceita: r.aceita, guia: r.guia });
	} catch (erro) {
		// O envio sem resposta também muda a guia
		if (erro.extra && erro.extra.sem_resposta) await auditoria.registrar(req, { tabela: 'gnre', entidade: 'Guia GNRE', registroId: Number(req.params.guia), acao: 'A', antes: { situacao: '' }, depois: { situacao: 'Enviada, sem resposta do portal' }, rotulos: ROTULOS_ENVIO, descricao: 'transmissão ao Portal GNRE' });
		responderErro(res, 'transmitir a guia GNRE', erro, 'Abra a guia de novo e confira a situação antes de repetir.');
	}
}

module.exports.transmitir = (req, res) => transmitirGuia(req, res, PERM.transmitir,
	(nota, g) => transmissao.transmitir(nota, g, { usuario: req.userId, confirmarReenvio: (req.body || {}).confirmar_reenvio === true }));

module.exports.transmitirLote = (req, res) => transmitirGuia(req, res, PERM.lote, (nota, g) => lote.transmitir(nota, g, {
	usuario: req.userId,
	aoCompletar: (antes, depois) => auditoria.registrar(req, { tabela: 'gnre', entidade: 'Guia GNRE', registroId: depois.id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), rotulos: ROTULOS, descricao: 'padrão da UF, na transmissão em lote' }),
}));

async function consultarGuia(req, res, permissao) {
	try {
		if (!(await pode(req, permissao))) return negar(res, permissao);
		const codigo = await notaVisivel(req, res);
		if (!codigo) return;
		const r = await transmissao.consultar(codigo, Number(req.params.guia) || 0, { usuario: req.userId });
		if (r.mudou) await auditarEnvio(req, r.antes, r.guia, 'consulta ao Portal GNRE');
		res.json({ message: r.mensagem, guia: r.guia });
	} catch (erro) { responderErro(res, 'consultar a guia GNRE', erro); }
}
module.exports.consultar = (req, res) => consultarGuia(req, res, PERM.consultar);
module.exports.consultarLote = (req, res) => consultarGuia(req, res, PERM.lote);

/** Códigos de ?notas=1,2 (sem repetição) ou null quando o parâmetro não veio. */
const notasPedidas = (req) => {
	const q = (req.query || {}).notas;
	return q === undefined || q === '' ? null : [...new Set(String(q).split(',').map((c) => Number(helper.verificarDecodificarPk(c.trim())) || 0).filter(Boolean))];
};

/** Notas do lote que o usuário pode ver: as marcadas ou, sem marcar, as dos filtros da listagem com guia por autorizar. */
async function notasDoLote(req) {
	const pedidas = notasPedidas(req);
	if (pedidas) {
		if (pedidas.length > lote.LIMITE) throw new guia.ErroGnre(422, `Marque até ${lote.LIMITE} notas por vez.`);
		const visiveis = new Set((await acoes.visiveis(req, pedidas)).map(Number));
		return { notas: pedidas.filter((c) => visiveis.has(c)), marcadas: true, excedeu: false };
	}
	const { sql, erro } = await require('../financeiro/faturamento_documentos')._interno.condicaoListagem(req);
	if (erro) throw new guia.ErroGnre(erro.status, erro.message);
	const notas = await lote.notasFiltradas(sql);
	return { notas: notas.slice(0, lote.LIMITE), marcadas: false, excedeu: notas.length > lote.LIMITE };
}

module.exports.conferirLote = async function (req, res) {
	try {
		if (!(await pode(req, PERM.lote))) return negar(res, PERM.lote);
		const { notas, marcadas, excedeu } = await notasDoLote(req);
		// Nas filtradas, a guia que já foi autorizada não interessa
		const itens = (await lote.conferir(notas)).filter((i) => marcadas || i.situacao !== 'AUTORIZADA' || i.acao);
		res.json({ itens, marcadas, excedeu, limite: lote.LIMITE });
	} catch (erro) { responderErro(res, 'conferir as guias GNRE', erro); }
};

module.exports.divergenciasLote = async function (req, res) {
	try {
		if (!(await pode(req, PERM.divergencias))) return negar(res, PERM.divergencias);
		const { notas } = await notasDoLote(req);
		res.json({ itens: lote.divergencias(await lote.conferir(notas)), notas: notas.length });
	} catch (erro) { responderErro(res, 'gerar a relação de divergências da GNRE', erro); }
};

module.exports.oferta = async function (req, res) {
	try {
		if (!(await pode(req, PERM.gerar))) return negar(res, PERM.gerar);
		const pedidas = (notasPedidas(req) || []).slice(0, 500);
		res.json({ notas: await lote.oferta(await acoes.visiveis(req, pedidas)) });
	} catch (erro) { responderErro(res, 'verificar as guias GNRE das notas', erro); }
};

module.exports.imprimir = async function (req, res) {
	try {
		if (!(await pode(req, PERM.imprimir))) return negar(res, PERM.imprimir);
		const codigo = await notaVisivel(req, res);
		if (!codigo) return;
		const { nome, pdf } = await transmissao.imprimir(codigo, Number(req.params.guia) || 0, { usuario: req.userId });
		res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${nome}"`, 'Cache-Control': 'private, no-store' });
		res.send(pdf);
	} catch (erro) { responderErro(res, 'imprimir a guia GNRE', erro); }
};

async function empresaLiberada(req, res) {
	const filial = Number(req.params.filial) || 0;
	if (filial && await filiais.liberada(req, filial)) return filial;
	res.status(404).json({ message: 'Empresa não encontrada.' });
	return null;
}

module.exports.parametros = async function (req, res) {
	try {
		if (!(await pode(req, PERM.parametros))) return negar(res, PERM.parametros);
		const filial = await empresaLiberada(req, res);
		if (filial) res.json(await parametros.abrir(filial));
	} catch (erro) { responderErro(res, 'carregar os parâmetros da GNRE', erro); }
};

const padroesParaLog = (lista) => lista.map((p) => `${p.uf}: ${IMPOSTOS[p.tipo_imposto] || p.tipo_imposto}, receita ${p.receita || '-'}, documento ${p.documento || '-'}, produto ${p.produto || '-'}, detalhamento ${p.detalhamento || '-'}, IE ${p.transmitir_ie}`).join('; ');
const parametrosParaLog = (p) => ({ ambiente: p.ambiente === 'PRODUCAO' ? 'Produção' : 'Homologação', ultimo_lote: p.ultimo_lote, padroes: padroesParaLog(p.padroes) });

module.exports.gravarParametros = async function (req, res) {
	try {
		if (!(await pode(req, PERM.parametros))) return negar(res, PERM.parametros);
		const filial = await empresaLiberada(req, res);
		if (!filial) return;
		const { antes, depois } = await parametros.gravar(filial, req.body || {});
		await auditoria.registrar(req, {
			tabela: 'parametro_gnre', entidade: 'Parâmetros da GNRE', registroId: filial, acao: antes.id ? 'A' : 'I', antes: antes.id ? parametrosParaLog(antes) : undefined, depois: parametrosParaLog(depois),
			rotulos: { ambiente: 'Ambiente', ultimo_lote: 'Último lote transmitido', padroes: 'Padrões por UF' }, descricao: `empresa ${filial}`,
		});
		res.json({ message: 'Parâmetros da GNRE gravados.', parametros: depois });
	} catch (erro) { responderErro(res, 'gravar os parâmetros da GNRE', erro); }
};
