/*** SAX WEB: script_shopping_chamada_capital.sql ***/

/***INDICE IDX_SHP_CHCAP_BOX_ORDEM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`shp_chamadacap_box` ADD KEY `IDX_SHP_CHCAP_BOX_ORDEM` (`ID_ORDEM`);

/***INDICE IDX_SHP_CHCAP_BOX_BOX***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`shp_chamadacap_box` ADD KEY `IDX_SHP_CHCAP_BOX_BOX` (`ID_BOX`);

/***INDICE IDX_SHP_CHCAP_BOX_TITULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`shp_chamadacap_box` ADD KEY `IDX_SHP_CHCAP_BOX_TITULO` (`ID_CT_RECEB`);

/***INDICE IDX_SHP_CHCAP_PREVIA_ORDEM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`shp_chamadacap_previa` ADD KEY `IDX_SHP_CHCAP_PREVIA_ORDEM` (`ID_ORDEM`);

/***INDICE IDX_SHP_CHCAP_PREVIA_BOX***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`shp_chamadacap_previa` ADD KEY `IDX_SHP_CHCAP_PREVIA_BOX` (`ID_BOX`);

/***INDICE IDX_SHP_CHCAP_PREVIA_PROP***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`shp_chamadacap_previa` ADD KEY `IDX_SHP_CHCAP_PREVIA_PROP` (`ID_PROPRIETARIO`);

/***INDICE IDX_SHP_CHCAP_DEFIN_ORDEM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`shp_chamadacap_definitivo` ADD KEY `IDX_SHP_CHCAP_DEFIN_ORDEM` (`ID_ORDEM`);

/***INDICE IDX_SHP_CHCAP_DEFIN_PROP***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`shp_chamadacap_definitivo` ADD KEY `IDX_SHP_CHCAP_DEFIN_PROP` (`ID_PROPRIETARIO`);
