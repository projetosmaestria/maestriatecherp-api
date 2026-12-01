/*
 * Tabelas fixas das Notas Fiscais de Serviço Qive (SAX desktop: _Shared/integracoes/Qive/uFrmPesquisaNFSeQive e
 * uIntegracaoQive, getListaJSONNFSe).
 */

/** Papel da empresa na NFS-e (o "Tipo" do desktop) e o ownerRoles enviado à Qive. */
const TIPOS = {
	tomador: { rotulo: 'Tomador', ajuda: 'A empresa é a tomadora do serviço (serviços contratados).', papel: 'taker' },
	emissor: { rotulo: 'Emissor', ajuda: 'A empresa é a prestadora, que emitiu a nota.', papel: 'emitter' },
	intermediador: { rotulo: 'Intermediador', ajuda: 'A empresa é a intermediária do serviço.', papel: 'intermediate' },
};
const TIPO_PADRAO = 'tomador';

/** O desktop abre com os últimos 10 dias. */
const DIAS_PADRAO = 10;
/** Limite de notas de uma consulta: acima disso, peça um período menor. */
const MAX_NOTAS = 2000;
/** A consulta fica guardada na API por este tempo (lista, busca, ordenação, exportação e prévia usam a mesma). */
const CACHE_MINUTOS = 10;

module.exports = { TIPOS, TIPO_PADRAO, DIAS_PADRAO, MAX_NOTAS, CACHE_MINUTOS };
