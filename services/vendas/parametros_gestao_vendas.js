const b = require('../financeiro/baixa/banco');
const { ErroBaixa } = b;

/*
 * Parâmetros da Gestão de Vendas (SAX desktop: VENDAS/form_cadastro/u_cadastroParametrosGestaoVendas.pas,
 * TFRM_CadastroParametrosGestaoVendas): uma linha em principal.parametros_gestaovendas, lida pelo desktop em
 * GESTAOVENDAS/objetos/uCatalogoUtils.pas.
 *
 *   QTDE_MINIMA_ETIQUETAS            quantidade múltipla para a impressão de etiquetas de clientes dos catálogos
 *                                    (int; o uso está desligado no desktop: a impressão de etiquetas não confere mais)
 *   REGISTRAR_CONTATO_EFETUAR_VENDA  S/N: ao faturar uma venda, o desktop registra um contato "VENDA/FATURAMENTO" do
 *                                    vendedor com o cliente (TNotaFiscalUtils.registrarContatoGestaoVendas)
 *
 * Sem linha gravada valem os padrões da tabela (0 e N); a gravação cria a linha, como o desktop.
 */

const CAMPOS = {
	qtde_minima_etiquetas: { coluna: 'QTDE_MINIMA_ETIQUETAS', rotulo: 'Quantidade múltipla para impressão de etiquetas', min: 0, max: 9999 },
	registrar_contato_venda: { coluna: 'REGISTRAR_CONTATO_EFETUAR_VENDA', rotulo: 'Registrar contato ao efetuar venda' },
};
const PADRAO = { id: 0, qtde_minima_etiquetas: 0, registrar_contato_venda: 'N' };
const semTabela = (e) => e && (e.original || e).errno === 1146;

/** A linha de parâmetros (ou os padrões). 409 quando a tabela não existe no banco. */
async function ler(tr = null, { travar = false } = {}) {
	try {
		const [l] = await b.consultar(`SELECT ID id, QTDE_MINIMA_ETIQUETAS qtde, REGISTRAR_CONTATO_EFETUAR_VENDA registrar FROM ${b.PRI()}.parametros_gestaovendas
			ORDER BY ID LIMIT 1${travar ? ' FOR UPDATE' : ''}`, {}, tr);
		if (!l) return { ...PADRAO };
		return { id: Number(l.id), qtde_minima_etiquetas: Number(l.qtde) || 0, registrar_contato_venda: l.registrar === 'S' ? 'S' : 'N' };
	} catch (e) {
		if (semTabela(e)) throw new ErroBaixa(409, 'Os parâmetros da Gestão de Vendas não existem neste banco de dados. Atualize o banco pelo MaestriaTech desktop antes de usar a tela.');
		throw e;
	}
}

/** Confere o corpo: devolve { valores, problemas } só com os campos que vieram. */
function validar(body = {}) {
	const valores = {};
	const problemas = [];
	if (body.qtde_minima_etiquetas !== undefined) {
		const n = Number(body.qtde_minima_etiquetas === '' ? 0 : body.qtde_minima_etiquetas);
		const c = CAMPOS.qtde_minima_etiquetas;
		if (!Number.isInteger(n) || n < c.min || n > c.max) problemas.push(`${c.rotulo}: informe um número inteiro de ${c.min} a ${c.max}.`);
		else valores.qtde_minima_etiquetas = n;
	}
	if (body.registrar_contato_venda !== undefined) {
		const v = body.registrar_contato_venda === true ? 'S' : body.registrar_contato_venda === false ? 'N' : String(body.registrar_contato_venda).toUpperCase();
		if (!['S', 'N'].includes(v)) problemas.push(`${CAMPOS.registrar_contato_venda.rotulo}: use Sim ou Não.`);
		else valores.registrar_contato_venda = v;
	}
	return { valores, problemas };
}

/** Grava (atualiza a linha ou cria a primeira), em transação. Devolve { antes, depois }. */
async function gravar(body, { tr: trExterna = null } = {}) {
	const { valores, problemas } = validar(body);
	if (problemas.length) throw new ErroBaixa(422, problemas.join(' '));
	if (!Object.keys(valores).length) throw new ErroBaixa(422, 'Nada a gravar.');
	return b.emTransacao(trExterna, async (tr) => {
		const antes = await ler(tr, { travar: true });
		const novo = { ...antes, ...valores };
		const params = { qtde: novo.qtde_minima_etiquetas, registrar: novo.registrar_contato_venda };
		if (antes.id) {
			await b.executar(`UPDATE ${b.PRI()}.parametros_gestaovendas SET QTDE_MINIMA_ETIQUETAS = :qtde, REGISTRAR_CONTATO_EFETUAR_VENDA = :registrar WHERE ID = :id`, { ...params, id: antes.id }, tr);
		} else {
			await b.inserir(`INSERT INTO ${b.PRI()}.parametros_gestaovendas (QTDE_MINIMA_ETIQUETAS, REGISTRAR_CONTATO_EFETUAR_VENDA) VALUES (:qtde, :registrar)`, params, tr);
		}
		return { antes, depois: await ler(tr) };
	});
}

module.exports = { CAMPOS, PADRAO, ler, validar, gravar };
