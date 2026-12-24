const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const acoes = require('../financeiro/faturamento_acoes');
const guia = require('../../services/fiscal/gnre/guia');
const parametros = require('../../services/fiscal/gnre/parametros');
const { AUXILIARES, IMPOSTOS, PERIODOS } = require('../../services/fiscal/gnre/regras');

/*
 * Guia GNRE do faturamento e parâmetros da GNRE da empresa (permissão, empresa liberada, auditoria e resposta).
 * Regras em services/fiscal/gnre. Decisões em docs/gnre/01_levantamento.md.
 *   GET  /faturamentos/:id/gnre          033.34 ou 033.40   guias da nota e a proposta de geração
 *   POST /faturamentos/:id/gnre          033.34             gera a conta a pagar e a guia
 *   PUT  /faturamentos/:id/gnre/:guia    033.40             altera os dados da guia não autorizada
 *   GET  /gnre/parametros/:filial        315.03             ambiente, último lote e padrões por UF
 *   PUT  /gnre/parametros/:filial        315.03
 */

const RAIZ = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const FATURAMENTO = `${RAIZ} &gt; Faturamento &gt; 033 - Gerenciador de faturamentos`;
const PERM = {
	gerar: { codigo: '033.34', acao: 'gerar a guia GNRE', caminho: `${FATURAMENTO} &gt; Marcar Gerar GNRE (033.34)` },
	alterar: { codigo: '033.40', acao: 'alterar os dados da guia GNRE', caminho: `${FATURAMENTO} &gt; Marcar Cancelar NFCom (033.40)` },
	parametros: { codigo: '315.03', acao: 'alterar os parâmetros das empresas', caminho: `${RAIZ} &gt; Supervisor &gt; 315 - Cadastro/parâmetros de empresas &gt; Marcar Alterar (315.03)` },
};
// 033.40: o catálogo do desktop chama a função de "Cancelar NFCom", mas é ela que o desktop confere em "Alterar dados"
// da GNRE (ConsNF.pas, AlterarDados1Click). O aviso usa o nome do catálogo, que é o que o supervisor encontra.
const pode = (req, p) => helper.verificarPermissao(p.codigo, req.userId);
const negar = (res, p) => res.status(403).json({ message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>` });

function responderErro(res, contexto, erro) {
	if (erro instanceof guia.ErroGnre) return res.status(erro.status).json({ message: erro.message, erros: erro.erros, ...erro.extra });
	console.error(`Erro em ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}. Nada foi gravado.` });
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
		const [gerar, alterar] = [await pode(req, PERM.gerar), await pode(req, PERM.alterar)];
		if (!gerar && !alterar) return negar(res, PERM.gerar);
		const codigo = await notaVisivel(req, res);
		if (!codigo) return;
		res.json({ ...(await guia.abrir(codigo)), permissoes: { gerar, alterar } });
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
