<?php
/**
 * Plugin Name: Uhlaka documents export
 * Description: Writes WP-Filebase's categories, files and rights as one package for Uhlaka's import (Tools → Export for Uhlaka). Reads only; changes nothing.
 * Version: 1.0.0
 * Requires PHP: 7.4
 * Author: Uhlaka
 * Author URI: https://uhlaka.org
 * License: GPL-2.0-or-later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 *
 * The package (ADR 0169 d11 of Uhlaka): a ZIP with `documents.json` at its
 * root and the files under `files/`, at their path in WP-Filebase's folder.
 * Uhlaka's `src/import/filebase.ts` reads it. Files only kept elsewhere
 * (WP-Filebase's remote files) are left out and counted.
 */

if ( ! defined( 'ABSPATH' ) && ! defined( 'UHLAKA_EXPORT_TEST' ) ) {
	exit;
}

/** A WordPress text (a name, a title) as plain words. */
function uhlaka_export_text( $text ) {
	$text = preg_replace( '/<[^>]*>/', '', (string) $text );
	return trim( html_entity_decode( $text, ENT_QUOTES | ENT_HTML5, 'UTF-8' ) );
}

/** Whether WP-Filebase gave it to some roles only: its list of roles is not empty. */
function uhlaka_export_limited( $roles ) {
	return trim( (string) $roles, '| ' ) !== '';
}

/**
 * The package written at `$zip_path` from WP-Filebase's rows, as they come
 * from its tables, and its folder. Returns what it holds and what it left out.
 *
 * @param array  $cats    Rows of `wpfb_cats`.
 * @param array  $files   Rows of `wpfb_files`.
 * @param string $folder  WP-Filebase's folder, where `file_path` starts.
 * @param string $site    The site's address.
 * @param string $zip_path Where to write the ZIP.
 * @return array{categories:int,files:int,remote:int,missing:string[]}
 */
function uhlaka_export_package( array $cats, array $files, $folder, $site, $zip_path ) {
	$root = realpath( $folder );
	if ( false === $root ) {
		throw new RuntimeException( 'WP-Filebase\'s folder was not found: ' . $folder );
	}
	$categories = array();
	foreach ( $cats as $row ) {
		$categories[] = array(
			'id'      => (int) $row['cat_id'],
			'parent'  => (int) ( $row['cat_parent'] ?? 0 ),
			'name'    => uhlaka_export_text( $row['cat_name'] ?? '' ),
			'path'    => trim( (string) ( $row['cat_path'] ?? '' ), '/' ),
			'order'   => (int) ( $row['cat_order'] ?? 0 ),
			'limited' => uhlaka_export_limited( $row['cat_user_roles'] ?? '' ),
		);
	}
	$zip = new ZipArchive();
	if ( true !== $zip->open( $zip_path, ZipArchive::CREATE | ZipArchive::OVERWRITE ) ) {
		throw new RuntimeException( 'The package could not be written at ' . $zip_path );
	}
	$listed  = array();
	$remote  = 0;
	$missing = array();
	foreach ( $files as $row ) {
		if ( ! empty( $row['file_remote_uri'] ) ) {
			++$remote;
			continue;
		}
		$path = ltrim( str_replace( '\\', '/', (string) ( $row['file_path'] ?? '' ) ), '/' );
		$full = '' === $path ? false : realpath( $root . '/' . $path );
		// Only a file inside WP-Filebase's folder: a path that climbs out of it is never read.
		if ( false === $full || ! is_file( $full ) || strpos( str_replace( '\\', '/', $full ), str_replace( '\\', '/', $root ) . '/' ) !== 0 ) {
			$missing[] = $path;
			continue;
		}
		$zip->addFile( $full, 'files/' . $path );
		$listed[] = array(
			'id'          => (int) $row['file_id'],
			'category'    => (int) ( $row['file_category'] ?? 0 ),
			'title'       => uhlaka_export_text( ( $row['file_display_name'] ?? '' ) !== '' ? $row['file_display_name'] : ( $row['file_name'] ?? '' ) ),
			'description' => uhlaka_export_text( $row['file_description'] ?? '' ),
			'date'        => (string) ( $row['file_date'] ?? '' ),
			'hidden'      => ! empty( $row['file_offline'] ),
			'limited'     => uhlaka_export_limited( $row['file_user_roles'] ?? '' ),
			'downloads'   => (int) ( $row['file_hits'] ?? 0 ),
			'path'        => $path,
			'name'        => (string) ( $row['file_name'] ?? basename( $path ) ),
		);
	}
	$index = array(
		'format'     => 'uhlaka-documents',
		'version'    => 1,
		'source'     => 'wp-filebase',
		'site'       => (string) $site,
		'categories' => $categories,
		'files'      => $listed,
	);
	$zip->addFromString( 'documents.json', json_encode( $index, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ) );
	if ( true !== $zip->close() ) {
		throw new RuntimeException( 'The package could not be finished; is there room on the server?' );
	}
	return array(
		'categories' => count( $categories ),
		'files'      => count( $listed ),
		'remote'     => $remote,
		'missing'    => $missing,
	);
}

if ( ! function_exists( 'add_action' ) ) {
	return;
}

/** WP-Filebase's folder, as WP-Filebase finds it. */
function uhlaka_export_folder() {
	$options = get_option( 'wpfilebase' );
	$path    = is_array( $options ) && ! empty( $options['upload_path'] ) ? $options['upload_path'] : 'wp-content/uploads/filebase';
	return path_is_absolute( $path ) ? $path : ABSPATH . $path;
}

add_action(
	'admin_menu',
	function () {
		add_management_page( 'Export for Uhlaka', 'Export for Uhlaka', 'manage_options', 'uhlaka-documents-export', 'uhlaka_export_screen' );
	}
);

/** The screen under Tools: what WP-Filebase holds, and one button. */
function uhlaka_export_screen() {
	global $wpdb;
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$cats  = $wpdb->prefix . 'wpfb_cats';
	$files = $wpdb->prefix . 'wpfb_files';
	echo '<div class="wrap"><h1>Export for Uhlaka</h1>';
	if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $files ) ) !== $files ) {
		echo '<p>WP-Filebase\'s tables were not found on this site, so there is nothing to export.</p></div>';
		return;
	}
	$count = (int) $wpdb->get_var( "SELECT COUNT(*) FROM `$files`" );
	echo '<p>' . esc_html( sprintf( 'WP-Filebase holds %d files. The package holds them all, with their categories and who could open them. Import it in Uhlaka under Tools, Import.', $count ) ) . '</p>';
	echo '<form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '">';
	echo '<input type="hidden" name="action" value="uhlaka_documents_export">';
	wp_nonce_field( 'uhlaka_documents_export' );
	submit_button( 'Download the package' );
	echo '</form></div>';
}

add_action(
	'admin_post_uhlaka_documents_export',
	function () {
		global $wpdb;
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( 'Only an administrator may export the documents.', 403 );
		}
		check_admin_referer( 'uhlaka_documents_export' );
		$cats  = $wpdb->get_results( 'SELECT * FROM `' . $wpdb->prefix . 'wpfb_cats`', ARRAY_A );
		$files = $wpdb->get_results( 'SELECT * FROM `' . $wpdb->prefix . 'wpfb_files`', ARRAY_A );
		$zip   = wp_tempnam( 'uhlaka-documents.zip' );
		try {
			uhlaka_export_package( (array) $cats, (array) $files, uhlaka_export_folder(), home_url(), $zip );
		} catch ( RuntimeException $error ) {
			wp_die( esc_html( $error->getMessage() ) );
		}
		nocache_headers();
		header( 'Content-Type: application/zip' );
		header( 'Content-Disposition: attachment; filename="documents-' . gmdate( 'Y-m-d' ) . '.zip"' );
		header( 'Content-Length: ' . filesize( $zip ) );
		readfile( $zip );
		unlink( $zip );
		exit;
	}
);
