const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const colunas = require('../../vendas/nota_saida_nucleo/colunas');
const consulta = require('../../vendas/consulta_cte/consulta');
const titulo = require('../../financeiro/baixa/titulo');
const boletos = require('../../financeiro/cobranca_bancaria/exclusao');

/*
 * CT-e cancelado na SEFAZ: grava o cad_cte e exclui os títulos a receber em aberto das parcelas, como o btnCancelarClick do
 * desktop (numa transação só). Serve ao cancelamento pela tela e à consulta na SEFAZ que descobre o cancelamento.
 *
 * O CT-e já está cancelado na SEFAZ quando chega aqui, então nada impede a gravação: título recebido ou com boleto
 * registrado no banco fica como está e volta em `titulos_mantidos`, para o usuário resolver no financeiro.
 */
const PRI = () => bancoEmpresa.banco('principal');
const int = (v) => Math.trunc(Number(v)) || 0;

const COM_BOLETO = 'tem boleto registrado no banco';

/** Títulos das parcelas: [{ parcela_id, codigo, parcela, valor, vencimento, impede: '' | motivo }]. */
async function titulosDoCte(id, t = null) {
	const titulos = (await consulta.lerParcelas(int(id), t)).filter((p) => p.titulo_existe);
	const comBoleto = new Set((await boletos.registrados(titulos.map((p) => p.titulo))).map((x) => int(x.codigo)));
	return titulos.map((p) => ({
		parcela_id: p.id, codigo: p.titulo, parcela: p.parcela, valor: p.valor, vencimento: p.vencimento,
		impede: p.baixado ? 'já foi recebido' : comBoleto.has(p.titulo) ? COM_BOLETO : '',
	}));
}

/**
 * Exclui os títulos em aberto do CT-e, na transação t (codigos: só esses). O recebido, o com boleto registrado e o com baixa
 * ligada ficam. Devolve { titulos_excluidos: [codigo], titulos_mantidos: [{ codigo, motivo }] }.
 */
async function excluirTitulos(id, t, codigos = null) {
	const excluidos = [];
	const mantidos = [];
	for (const x of await titulosDoCte(id, t)) {
		if (codigos && !codigos.includes(x.codigo)) continue;
		let motivoMantido = x.impede;
		if (!motivoMantido) {
			try { await titulo.excluirReceberGerado(t, x.codigo); } catch (e) {
				if (e.status !== 409) throw e;
				motivoMantido = 'tem baixa ligada a ele';
			}
		}
		if (motivoMantido) { mantidos.push({ codigo: x.codigo, motivo: motivoMantido }); continue; }
		await b.executar(`UPDATE ${PRI()}.cte_parcelas SET LIG_CODIGO_CT_RECEB = 0 WHERE ID = :p`, { p: int(x.parcela_id) }, t);
		excluidos.push(x.codigo);
	}
	return { titulos_excluidos: excluidos, titulos_mantidos: mantidos };
}

/** Grava o cancelamento. Devolve { titulos_excluidos: [codigo], titulos_mantidos: [{ codigo, motivo }] }. */
async function concluir(id, { protocolo, motivo }) {
	const valores = { SITUACAO_CTE: 'C', CANCELADA: 'S', ULT_MOTIVO_CTE: String(motivo || 'CT-e cancelado').slice(0, 255) };
	// Como no desktop, o protocolo do cancelamento fica no lugar do de autorização (que continua no XML)
	if (int(protocolo)) valores.PROTOCOLO_CTE = Number(protocolo);
	return b.emTransacao(null, async (t) => {
		await colunas.atualizar(t, PRI, 'cad_cte', valores, { ID_CTE: int(id) });
		return excluirTitulos(id, t);
	});
}

module.exports = { titulosDoCte, excluirTitulos, concluir };
