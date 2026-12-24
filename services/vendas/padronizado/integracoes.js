const b = require('../../financeiro/baixa/banco');
const { PUB, PRI } = require('./catalogo');
const consulta = require('./consulta');

/*
 * Pendências de integração depois de gravar um padronizado, como o CadPadronizado.btnGravarClick do desktop
 * (uFuncoesIntegracoes.pas). Cada integração só recebe a pendência nas empresas em que ela está ativa e em que o
 * padronizado está ligado a ela; a prioridade é a posição do objeto na lista de cada integração (+1), como no desktop.
 *   Xkey Marketplace (Plug4Market): PADRONIZADO (6) e ANUNCIO_PADRONIZADO (9); FOTO_PADRONIZADO (8) quando as fotos mudam
 *   Magento 2:  PADRONIZADO (9); FOTO_PADRONIZADO (10)
 *   Wapstore:   PADRONIZADO (9) só para o que ainda não foi criado lá (WAPSTORE_ID vazio), com "Integrar com a Wapstore"
 *               e a empresa integrando padronizados; FOTO_PADRONIZADO (10)
 *   Tray:       PRECO_PADRONIZADO quando o valor total muda, nas empresas que integram preço; e ESTOQUE_PADRONIZADO nas
 *               empresas processadas pelo SAX Web que integram estoque (os itens do kit podem ter mudado)
 * Uma integração que falhar só é registrada no log (não impede a gravação), como o desktop.
 */

async function inserir(t, { codigo, objeto, api, empresa, prioridade, valor = '' }) {
	await b.executar(`INSERT INTO ${PRI()}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
		VALUES (:codigo, :objeto, :api, NOW(), :empresa, :prioridade, :valor, 0, '') ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`,
	{ codigo, objeto, api, empresa, prioridade, valor: String(valor) }, t);
}

/** Empresas ativas na integração em que o padronizado está ligado (tabela por empresa e coluna "integrar"). */
const empresasLigadas = (t, { integracao, extra = '', ligacao }) => b.consultar(`SELECT i.EMPRESA_ID AS empresa FROM ${PRI()}.${integracao} i
	WHERE i.ATIVO = 'S' ${extra} ${ligacao ? `AND EXISTS (SELECT 1 FROM ${ligacao.tabela} x WHERE x.PADRONIZADO_ID = :codigo AND x.EMPRESA_ID = i.EMPRESA_ID AND x.${ligacao.coluna} = 'S')` : ''}`,
{ codigo: ligacao ? ligacao.codigo : 0 }, t);

/**
 * Grava as pendências. `fotos`: as fotos mudaram; `preco`: o valor total mudou; `cadastro`: dados/itens gravados.
 * Devolve [{ api, objeto, empresa }] do que entrou na fila.
 */
async function avisar(t, codigo, { cadastro = true, fotos = false, preco = false } = {}) {
	const existe = await consulta.tabelasExistentes(t);
	const feitas = [];
	const enfileirar = async (api, empresas, objetos) => {
		for (const { empresa } of empresas) {
			for (const [objeto, prioridade, valor] of objetos) {
				await inserir(t, { codigo, objeto, api, empresa: Number(empresa), prioridade, valor });
				feitas.push({ api, objeto, empresa: Number(empresa) });
			}
		}
	};
	const tentar = async (api, rotina) => {
		try { await rotina(); } catch (erro) { console.error(`[padronizado] pendência ${api} do padronizado ${codigo}:`, erro.message); }
	};

	if (existe('principal', 'integracao_plug4market') && existe('publico', 'padronizado_plug4market_anuncio')) {
		await tentar('PLUG4MARKET', async () => {
			const empresas = await empresasLigadas(t, { integracao: 'integracao_plug4market', ligacao: { tabela: `${PUB()}.padronizado_plug4market_anuncio`, coluna: 'INTEGRAR_PLUG4MARKET', codigo } });
			await enfileirar('PLUG4MARKET', empresas, [...(cadastro ? [['PADRONIZADO', 6], ['ANUNCIO_PADRONIZADO', 9]] : []), ...(fotos ? [['FOTO_PADRONIZADO', 8]] : [])]);
		});
	}
	if (existe('principal', 'integracao_magento2') && existe('principal', 'padronizado_magento2_filial')) {
		await tentar('MAGENTO2', async () => {
			const empresas = await empresasLigadas(t, { integracao: 'integracao_magento2', ligacao: { tabela: `${PRI()}.padronizado_magento2_filial`, coluna: 'INTEGRAR_MAGENTO2', codigo } });
			await enfileirar('MAGENTO2', empresas, [...(cadastro ? [['PADRONIZADO', 9]] : []), ...(fotos ? [['FOTO_PADRONIZADO', 10]] : [])]);
		});
	}
	if (existe('principal', 'integracao_wapstore')) {
		await tentar('WAPSTORE', async () => {
			const [p] = await b.consultar(`SELECT IFNULL(WAPSTORE_ID, 0) AS wapstore, IF(INTEGRAR_WAPSTORE = 'S', 'S', 'N') AS integrar FROM ${PUB()}.cad_padr WHERE CODIGO = :codigo`, { codigo }, t);
			if (cadastro && p && p.integrar === 'S') {
				// O que já está na loja só é alterado pelas empresas da web (o desktop não atualiza o kit)
				const web = Number(p.wapstore) > 0 ? " AND i.PROCESSADO_POR = 'WEB'" : '';
				if (!web || existe('principal', 'pedido_wapstore')) await enfileirar('WAPSTORE', await empresasLigadas(t, { integracao: 'integracao_wapstore', extra: `AND i.INTEGRAR_PADRONIZADO = 'S'${web}` }), [['PADRONIZADO', 9]]);
			}
			if (fotos) await enfileirar('WAPSTORE', await empresasLigadas(t, { integracao: 'integracao_wapstore' }), [['FOTO_PADRONIZADO', 10]]);
		});
	}
	if (preco && existe('principal', 'integracao_tray') && existe('publico', 'padronizado_tray_filial')) {
		await tentar('TRAY', async () => {
			const empresas = await empresasLigadas(t, { integracao: 'integracao_tray', extra: "AND i.INTEGRAR_PRECO_PRODUTO = 'S'", ligacao: { tabela: `${PUB()}.padronizado_tray_filial`, coluna: 'INTEGRAR_TRAY', codigo } });
			await enfileirar('TRAY', empresas, [['PRECO_PADRONIZADO', 0, codigo]]);
		});
	}
	if (existe('principal', 'pedido_tray') && existe('publico', 'padronizado_tray_filial')) {
		await tentar('TRAY', async () => {
			const empresas = await empresasLigadas(t, { integracao: 'integracao_tray', extra: "AND i.PROCESSADO_POR = 'WEB' AND i.INTEGRAR_ESTOQUE = 'S'", ligacao: { tabela: `${PUB()}.padronizado_tray_filial`, coluna: 'INTEGRAR_TRAY', codigo } });
			await enfileirar('TRAY', empresas, [['ESTOQUE_PADRONIZADO', 0, codigo]]);
		});
	}
	return feitas;
}

module.exports = { avisar };
