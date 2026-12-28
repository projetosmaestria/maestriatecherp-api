const { ErroBaixa } = require('../../financeiro/baixa/banco');
const filiais = require('../../../utils/filiais_usuario');
const cte = require('../../compra/documento_recebido/cte');
const vinculo = require('../../compra/documento_recebido/vinculo');
const consulta = require('./consulta');
const { resumirCte, semInternos, chaveValida, soDigitos } = require('./regras');

/*
 * "Faturar selecionados" dos Conhecimentos de Transporte Qive: os CT-e escolhidos viram notas de frete com o mesmo
 * serviço de Documentos fiscais recebidos (services/compra/documento_recebido/cte.js); aqui só muda de onde vem o XML.
 * corpo: { ids: [chaves], consulta: { empresa, tipo, de, ate, somente_cnpj }, dados, confirmados: [chaves] }.
 */

const AUTORIZADO = ['', '100', '150'];

/** CT-e escolhidos, no formato que o lançamento usa. */
async function documentos(req, corpo = {}) {
	const chaves = [...new Set((Array.isArray(corpo.ids) ? corpo.ids : []).map(soDigitos).filter(chaveValida))];
	if (!chaves.length) throw new ErroBaixa(422, 'Selecione os CT-e que serão lançados.');
	if (chaves.length > cte.LIMITE) throw new ErroBaixa(422, `Lance até ${cte.LIMITE} CT-e por vez.`);
	const filtros = corpo.consulta || {};
	const empresa = Number(filtros.empresa) || 0;
	if (!empresa || !(await filiais.liberada(req, empresa))) throw new ErroBaixa(403, 'A empresa escolhida não está liberada para você.');
	const nome = ((await consulta.opcoes()).empresas.find((e) => e.codigo === empresa) || {}).texto || '';

	const docs = [];
	for (const chave of chaves) {
		const { xml } = await consulta.xml({ ...filtros, empresa, chave });
		const r = semInternos(resumirCte(chave, xml));
		const motivo = AUTORIZADO.includes(String(r.situacao_sefaz || '')) ? await vinculo.motivoDaChave(chave, empresa, 'CTE') : 'O CT-e não está autorizado pela SEFAZ.';
		docs.push({
			id: chave, chave, tipo: 'CTE', externo: true, xml, motivo, empresa, empresa_nome: nome,
			numero: r.numero, emitente: r.emitente, emitente_doc: r.emitente_doc, emissao: r.emissao, valor: r.valor,
		});
	}
	return docs;
}

const conferir = (req, corpo) => cte.conferir(req, corpo, documentos);

async function lancar(req, corpo) {
	const r = await cte.lancar(req, corpo, documentos);
	await consulta.atualizarNoSax(r.resultados.filter((x) => x.ok).map((x) => x.id)); // a lista guardada ainda diria "Fora do SAX"
	return r;
}

module.exports = { conferir, lancar, documentos };
