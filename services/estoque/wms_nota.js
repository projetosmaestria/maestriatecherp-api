const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Endereçamento do armazém (WMS do SAX desktop, tabelas amz_*) desfeito quando a nota é cancelada ou excluída, como o
 * desktop (ARMAZEM/entidades/uEnderecoProdutoUtils.pas, ExclusaoFaturaArmazem l. 53-110; chamado pelo Cancelar da ordem,
 * VENDAS/OrdensFatur.pas l. 518-545, pelo Estornar da ordem, l. 331-360, pelo cancelamento do Gerenciador,
 * VENDAS/objetos/UNotaFiscalUtils.pas l. 164-190, e pela exclusão do faturamento, VENDAS/ConsNF.pas l. 5081-5160).
 * Só com o parâmetro "Ativar recursos de armazém (WMS)" (parametros.ATIVAR_RECURSOS_WMS = 'S') e as tabelas no banco.
 * Para cada linha do histórico da nota (amz_historico.ID_FATURA):
 *   - saída (ENT_SAI 'S', o produto saiu do endereço com a nota): a quantidade volta ao endereço e a posição fica ocupada;
 *   - entrada ('E', o produto entrou no endereço com a nota): a quantidade sai do endereço (se ele ainda a tem) e a posição
 *     é desocupada quando zera;
 *   - o histórico da nota é apagado e o lote de pedidos da linha volta a "reservado" (amz_endereco_lotes_ped).
 * Diferenças do desktop (defeitos não copiados, docs/ordem_faturamento/03_recebimentos_cancelar.md):
 *   - o desktop somava a quantidade num endereço que não existia mais (UPDATE sem linha, a quantidade se perdia); aqui o
 *     endereço do produto é recriado na mesma posição;
 *   - o desktop desfazia o endereçamento mesmo quando o cancelamento da nota falhava (OrdensFatur.pas l. 515-518); aqui
 *     roda dentro da transação do cancelamento/exclusão e é desfeito junto se ela falhar;
 *   - na entrada sem quantidade suficiente no endereço o desktop não fazia nada e não avisava; aqui vira aviso.
 * Devolve { linhas, logs, avisos }: `logs` vão para o log do desktop (registrarLogs) depois da transação confirmada.
 */

const P = () => bancoEmpresa.prefixo();
const num = (v) => Number(v) || 0;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const qtde = (v) => num(v).toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });

const TABELAS = ['amz_historico', 'amz_endereco_produto', 'amz_predios_endereco', 'amz_endereco_lotes_ped', 'amz_predios', 'produtos_volumes'];
const cacheTabelas = bancoEmpresa.porEmpresa(() => ({ lista: null }));

/** Tabelas do armazém que existem no banco principal desta empresa. */
async function tabelas(transaction) {
	const cache = cacheTabelas();
	if (!cache.lista) {
		const l = await consultar(`SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN (:tabelas)`,
			{ banco: `${P()}_principal`, tabelas: TABELAS }, transaction).catch(() => []);
		cache.lista = new Set(l.map((x) => String(x.t).toLowerCase()));
	}
	return cache.lista;
}

/** O WMS está ligado (parâmetro do sistema) e o banco tem as tabelas do histórico e dos endereços? */
async function ativo(transaction) {
	const t = await tabelas(transaction);
	if (!t.has('amz_historico') || !t.has('amz_endereco_produto')) return false;
	const [par] = await consultar(`SELECT ATIVAR_RECURSOS_WMS FROM ${P()}_principal.parametros LIMIT 1`, {}, transaction).catch(() => [null]);
	return texto(par && par.ATIVAR_RECURSOS_WMS).toUpperCase() === 'S';
}

/** Linhas do histórico de endereçamento da nota (só leitura). */
async function historicoDaNota(nota, transaction) {
	return consultar(`SELECT ID, ID_PRODUTO, ID_VOLUME, ID_PREDIO, NIVEL, POSICAO, QTDE, ENT_SAI, ID_LOTEPEDIDO
		FROM ${P()}_principal.amz_historico WHERE ID_FATURA = :nota ORDER BY ID`, { nota: num(nota) }, transaction);
}

async function ocupar(t, linha, ocupado, transaction) {
	if (!t.has('amz_predios_endereco')) return;
	await executar(`UPDATE ${P()}_principal.amz_predios_endereco SET OCUPADO = :ocupado WHERE ID_PREDIO = :predio AND NIVEL = :nivel AND POSICAO = :posicao`,
		{ ocupado: ocupado ? 'S' : 'N', predio: num(linha.ID_PREDIO), nivel: num(linha.NIVEL), posicao: num(linha.POSICAO) }, transaction);
}

async function volume(t, id, transaction) {
	if (!t.has('produtos_volumes') || !num(id)) return String(num(id));
	const [v] = await consultar(`SELECT DESCRICAO FROM ${P()}_principal.produtos_volumes WHERE ID = :id`, { id: num(id) }, transaction).catch(() => []);
	return texto(v && v.DESCRICAO) || String(num(id));
}

/**
 * Desfaz o endereçamento da nota (dentro da transação de quem chama). `entSaiNota` ('S' ou 'E') vale para a linha do
 * histórico sem direção (ENT_SAI 'X'). Sem WMS ativo ou sem histórico: não faz nada.
 */
async function desfazerDaNota(nota, { transaction, entSaiNota = 'S' } = {}) {
	const r = { linhas: 0, logs: [], avisos: [] };
	if (!num(nota) || !(await ativo(transaction))) return r;
	const t = await tabelas(transaction);
	const historico = await historicoDaNota(nota, transaction);
	if (!historico.length) return r;
	for (const h of historico) {
		const direcao = ['S', 'E'].includes(texto(h.ENT_SAI).toUpperCase()) ? texto(h.ENT_SAI).toUpperCase() : texto(entSaiNota).toUpperCase();
		const q = num(h.QTDE);
		const chave = { produto: num(h.ID_PRODUTO), volume: num(h.ID_VOLUME), predio: num(h.ID_PREDIO), nivel: num(h.NIVEL), posicao: num(h.POSICAO) };
		const onde = `Prédio: ${chave.predio}, Nível: ${chave.nivel}, Posição: ${chave.posicao}`;
		const [end] = await consultar(`SELECT ID, QTDE_POSICAO FROM ${P()}_principal.amz_endereco_produto
			WHERE ID_PRODUTO = :produto AND ID_VOLUME = :volume AND ID_PREDIO = :predio AND NIVEL = :nivel AND POSICAO = :posicao FOR UPDATE`, chave, transaction);
		const descricaoVolume = await volume(t, chave.volume, transaction);
		if (direcao === 'S') {
			if (end) {
				await executar(`UPDATE ${P()}_principal.amz_endereco_produto SET QTDE_POSICAO = QTDE_POSICAO + :q WHERE ID = :id`, { q, id: num(end.ID) }, transaction);
			} else {
				// O endereço do produto não existe mais (zerado e apagado): recriado na mesma posição
				const [pr] = t.has('amz_predios') ? await consultar(`SELECT ID_GALPAO, ID_RUA FROM ${P()}_principal.amz_predios WHERE ID = :predio`, { predio: chave.predio }, transaction) : [];
				const [prod] = await consultar(`SELECT UNIDADE FROM ${P()}_publico.cad_prod WHERE CODIGO = :produto`, { produto: chave.produto }, transaction).catch(() => []);
				await executar(`INSERT INTO ${P()}_principal.amz_endereco_produto (ID_PRODUTO, ID_GALPAO, ID_RUA, ID_PREDIO, NIVEL, POSICAO, ID_VOLUME, QTDE_POSICAO, UNIDADE, DATA_CADASTRO)
					VALUES (:produto, :galpao, :rua, :predio, :nivel, :posicao, :volume, :q, :unidade, CURDATE())`,
				{ ...chave, galpao: num(pr && pr.ID_GALPAO), rua: num(pr && pr.ID_RUA), q, unidade: texto(prod && prod.UNIDADE) || 'UND' }, transaction);
			}
			await ocupar(t, h, true, transaction);
			r.logs.push(`WMS - O produto ${chave.produto}/volume: ${descricaoVolume} foi adicionado no endereço: ${onde}, Qtde: ${qtde(q)} na estorno/exclusão do faturamento saída.`);
		} else if (end && num(end.QTDE_POSICAO) >= q - 1e-6) {
			await executar(`UPDATE ${P()}_principal.amz_endereco_produto SET QTDE_POSICAO = QTDE_POSICAO - :q WHERE ID = :id`, { q, id: num(end.ID) }, transaction);
			if (Math.abs(num(end.QTDE_POSICAO) - q) < 1e-6) await ocupar(t, h, false, transaction);
			r.logs.push(`WMS - O produto ${chave.produto}/volume: ${descricaoVolume} foi excluído/baixado do endereço: ${onde}, Qtde: ${qtde(q)} na exclusão da nota de entrada.`);
		} else {
			r.avisos.push(`Armazém: o produto ${chave.produto} (volume ${descricaoVolume}) não foi baixado do endereço ${onde}: o endereço tem ${qtde(end ? end.QTDE_POSICAO : 0)} e a nota tinha posto ${qtde(q)}. Confira o endereçamento no MaestriaTech desktop.`);
		}
		if (num(h.ID_LOTEPEDIDO) && t.has('amz_endereco_lotes_ped')) {
			await executar(`UPDATE ${P()}_principal.amz_endereco_lotes_ped SET ENDERECO_FLAG = 'R', QTDE_FATURADA = 0
				WHERE LOTE_SEPARACAO_ID = :lote AND ID_PRODUTO = :produto`, { lote: num(h.ID_LOTEPEDIDO), produto: chave.produto }, transaction);
		}
		r.linhas += 1;
	}
	await executar(`DELETE FROM ${P()}_principal.amz_historico WHERE ID_FATURA = :nota`, { nota: num(nota) }, transaction);
	return r;
}

/** Grava no log do desktop as mensagens do WMS (depois da transação confirmada; falha não desfaz nada). */
async function registrarLogs(req, logs = []) {
	if (!logs.length || !req) return;
	const auditoria = require('../../utils/auditoria');
	for (const l of logs) await auditoria.logDesktop(req, '5', `${l} (MaestriaTech)`).catch(() => null);
}

module.exports = { ativo, historicoDaNota, desfazerDaNota, registrarLogs };
